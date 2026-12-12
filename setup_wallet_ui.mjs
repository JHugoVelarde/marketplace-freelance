import fs from "node:fs";
import path from "node:path";

const files = {
  "supabase/migrations/0008_wallet_withdrawals.sql": `-- Módulo Billetera y Retiros de Freelancers

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'withdrawal_status_enum') THEN
    CREATE TYPE withdrawal_status_enum AS ENUM ('pending', 'processing', 'paid', 'rejected', 'cancelled');
  END IF;
END$$;

CREATE TABLE IF NOT EXISTS withdrawal_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  freelancer_id UUID NOT NULL REFERENCES profiles(id),
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  currency_code CHAR(3) NOT NULL DEFAULT 'USD',
  payout_method TEXT NOT NULL CHECK (payout_method IN ('bank_transfer_bo', 'qr_bolivia', 'bank_transfer_intl')),
  payout_details JSONB NOT NULL DEFAULT '{}',
  status withdrawal_status_enum NOT NULL DEFAULT 'pending',
  payout_reference TEXT,
  admin_notes TEXT,
  processed_by_admin_id UUID REFERENCES profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ
);

ALTER TABLE withdrawal_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "withdrawals_select_own_or_admin" ON withdrawal_requests;
CREATE POLICY "withdrawals_select_own_or_admin"
  ON withdrawal_requests FOR SELECT
  USING (freelancer_id = auth.uid() OR is_admin());

DROP POLICY IF EXISTS "withdrawals_insert_own" ON withdrawal_requests;
CREATE POLICY "withdrawals_insert_own"
  ON withdrawal_requests FOR INSERT
  WITH CHECK (freelancer_id = auth.uid());

DROP POLICY IF EXISTS "withdrawals_update_admin" ON withdrawal_requests;
CREATE POLICY "withdrawals_update_admin"
  ON withdrawal_requests FOR UPDATE
  USING (is_admin())
  WITH CHECK (is_admin());

CREATE INDEX IF NOT EXISTS idx_withdrawals_freelancer_status
  ON withdrawal_requests (freelancer_id, status, created_at DESC);

CREATE OR REPLACE FUNCTION public.request_freelancer_withdrawal(
  p_freelancer_id UUID,
  p_amount_minor BIGINT,
  p_payout_method TEXT,
  p_payout_details JSONB
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_earned BIGINT;
  v_committed BIGINT;
  v_available BIGINT;
  v_withdrawal_id UUID;
BEGIN
  IF p_amount_minor IS NULL OR p_amount_minor < 100 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR:El monto mínimo de retiro es $1.00 USD';
  END IF;

  -- Serializa solicitudes concurrentes del mismo freelancer
  PERFORM 1 FROM profiles WHERE id = p_freelancer_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND:Perfil no encontrado';
  END IF;

  SELECT COALESCE(SUM(le.amount_minor), 0) INTO v_earned
  FROM ledger_entries le
  JOIN contracts c ON c.id = le.contract_id
  WHERE c.freelancer_id = p_freelancer_id
    AND le.account_type = 'freelancer_payable'
    AND le.entry_type = 'credit';

  SELECT COALESCE(SUM(w.amount_minor), 0) INTO v_committed
  FROM withdrawal_requests w
  WHERE w.freelancer_id = p_freelancer_id
    AND w.status IN ('pending', 'processing', 'paid');

  v_available := v_earned - v_committed;

  IF p_amount_minor > v_available THEN
    RAISE EXCEPTION 'CONFLICT_STATE:Saldo disponible insuficiente para este retiro';
  END IF;

  INSERT INTO withdrawal_requests (
    freelancer_id, amount_minor, currency_code, payout_method, payout_details, status
  )
  VALUES (
    p_freelancer_id, p_amount_minor, 'USD', p_payout_method, p_payout_details, 'pending'
  )
  RETURNING id INTO v_withdrawal_id;

  INSERT INTO audit_logs (actor_id, entity_type, entity_id, action, from_state, to_state, payload)
  VALUES (
    p_freelancer_id, 'withdrawal_request', v_withdrawal_id, 'withdrawal_requested', NULL, 'pending',
    jsonb_build_object('amount_minor', p_amount_minor, 'payout_method', p_payout_method)
  );

  RETURN v_withdrawal_id;
END;
$$;
`,

  "src/modules/wallet/actions.ts": `"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { DomainError, toActionError, type ActionResult } from "@/lib/errors";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { requireAuthenticatedUser } from "@/modules/auth-profiles/service";
import { requireAdminUser } from "@/modules/admin/service";
import { notifyEvent } from "@/modules/notifications/service";

const requestWithdrawalSchema = z
  .object({
    amountMinor: z.number().int().min(100, "El monto mínimo de retiro es $1.00 USD."),
    payoutMethod: z.enum(["bank_transfer_bo", "qr_bolivia", "bank_transfer_intl"]),
    accountHolder: z.string().trim().min(3, "Ingresa el nombre del titular.").max(120),
    bankName: z.string().trim().min(2, "Ingresa el banco o billetera.").max(120),
    accountNumber: z.string().trim().min(3, "Ingresa el número de cuenta o celular QR.").max(120),
    notes: z.string().trim().max(300).optional(),
  })
  .strict();

const processWithdrawalSchema = z
  .object({
    withdrawalId: z.string().uuid(),
    decision: z.enum(["paid", "rejected"]),
    payoutReference: z.string().trim().max(160).optional(),
    adminNotes: z.string().trim().max(500).optional(),
  })
  .strict();

export async function requestWithdrawalAction(
  rawInput: unknown
): Promise<ActionResult<{ withdrawalId: string }>> {
  try {
    const parsed = requestWithdrawalSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError(
        "VALIDATION_ERROR",
        "Revisa los datos de tu solicitud de retiro.",
        parsed.error.flatten().fieldErrors
      );
    }

    const supabase = await createServerSupabaseClient();
    const user = await requireAuthenticatedUser(supabase);
    const admin = createAdminSupabaseClient();

    const { data: withdrawalId, error } = await admin.rpc("request_freelancer_withdrawal", {
      p_freelancer_id: user.id,
      p_amount_minor: parsed.data.amountMinor,
      p_payout_method: parsed.data.payoutMethod,
      p_payout_details: {
        accountHolder: parsed.data.accountHolder,
        bankName: parsed.data.bankName,
        accountNumber: parsed.data.accountNumber,
        notes: parsed.data.notes ?? "",
      },
    });

    if (error || !withdrawalId) {
      const msg = error?.message ?? "No se pudo registrar la solicitud de retiro.";
      if (msg.includes("CONFLICT_STATE:")) {
        throw new DomainError("CONFLICT_STATE", msg.split("CONFLICT_STATE:")[1]);
      }
      if (msg.includes("VALIDATION_ERROR:")) {
        throw new DomainError("VALIDATION_ERROR", msg.split("VALIDATION_ERROR:")[1]);
      }
      throw new DomainError("INTERNAL_ERROR", msg);
    }

    revalidatePath("/wallet");
    revalidatePath("/admin");
    return { ok: true, data: { withdrawalId: withdrawalId as string } };
  } catch (err) {
    return toActionError(err);
  }
}

export async function processWithdrawalAction(
  rawInput: unknown
): Promise<ActionResult<{ withdrawalId: string; status: string }>> {
  try {
    const parsed = processWithdrawalSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError("VALIDATION_ERROR", "Datos de procesamiento inválidos.");
    }

    if (
      parsed.data.decision === "paid" &&
      (!parsed.data.payoutReference || parsed.data.payoutReference.length < 3)
    ) {
      throw new DomainError(
        "VALIDATION_ERROR",
        "Ingresa la referencia bancaria o comprobante del pago realizado."
      );
    }

    const supabase = await createServerSupabaseClient();
    const adminUser = await requireAdminUser(supabase);
    const admin = createAdminSupabaseClient();

    const { data: reqRow, error: fetchErr } = await admin
      .from("withdrawal_requests")
      .select("id, freelancer_id, amount_minor, status")
      .eq("id", parsed.data.withdrawalId)
      .single();

    if (fetchErr || !reqRow) {
      throw new DomainError("NOT_FOUND", "Solicitud de retiro no encontrada.");
    }

    if (reqRow.status !== "pending" && reqRow.status !== "processing") {
      throw new DomainError("CONFLICT_STATE", "Esta solicitud de retiro ya fue procesada.");
    }

    const nowIso = new Date().toISOString();
    const { error: updErr } = await admin
      .from("withdrawal_requests")
      .update({
        status: parsed.data.decision,
        payout_reference: parsed.data.payoutReference ?? null,
        admin_notes: parsed.data.adminNotes ?? null,
        processed_by_admin_id: adminUser.id,
        processed_at: nowIso,
      })
      .eq("id", reqRow.id);

    if (updErr) {
      throw new DomainError("INTERNAL_ERROR", "No se pudo actualizar la solicitud de retiro.");
    }

    await admin.from("audit_logs").insert({
      actor_id: adminUser.id,
      entity_type: "withdrawal_request",
      entity_id: reqRow.id,
      action: parsed.data.decision === "paid" ? "withdrawal_paid" : "withdrawal_rejected",
      from_state: reqRow.status,
      to_state: parsed.data.decision,
      payload: {
        amount_minor: reqRow.amount_minor,
        payout_reference: parsed.data.payoutReference ?? null,
        admin_notes: parsed.data.adminNotes ?? null,
      },
    });

    const usdFormatted = (Number(reqRow.amount_minor) / 100).toFixed(2);
    await notifyEvent({
      recipientId: reqRow.freelancer_id,
      eventType: parsed.data.decision === "paid" ? "withdrawal_paid" : "withdrawal_rejected",
      title:
        parsed.data.decision === "paid"
          ? "Retiro pagado"
          : "Solicitud de retiro rechazada",
      body:
        parsed.data.decision === "paid"
          ? \`Tu retiro de $\${usdFormatted} USD fue transferido (Ref: \${parsed.data.payoutReference}).\`
          : \`Tu solicitud de retiro de $\${usdFormatted} USD fue rechazada. \${parsed.data.adminNotes ?? "El saldo volvió a tu billetera disponible."}\`,
      entityType: "milestone",
      entityId: reqRow.id,
    }).catch(() => undefined);

    revalidatePath("/admin");
    revalidatePath("/wallet");
    return {
      ok: true,
      data: {
        withdrawalId: reqRow.id,
        status: parsed.data.decision,
      },
    };
  } catch (err) {
    return toActionError(err);
  }
}
`,

  "src/components/wallet/WithdrawalRequestForm.tsx": `"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { requestWithdrawalAction } from "@/modules/wallet/actions";

interface WithdrawalRequestFormProps {
  availableBalanceMinor: number;
}

export function WithdrawalRequestForm({
  availableBalanceMinor,
}: WithdrawalRequestFormProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [amountUsd, setAmountUsd] = useState((availableBalanceMinor / 100).toFixed(2));
  const [payoutMethod, setPayoutMethod] = useState<
    "bank_transfer_bo" | "qr_bolivia" | "bank_transfer_intl"
  >("bank_transfer_bo");
  const [accountHolder, setAccountHolder] = useState("");
  const [bankName, setBankName] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    const parsedUsd = Number.parseFloat(amountUsd);
    if (Number.isNaN(parsedUsd) || parsedUsd < 1) {
      setError("Ingresa un monto válido (mínimo $1.00 USD).");
      return;
    }

    const amountMinor = Math.round(parsedUsd * 100);
    if (amountMinor > availableBalanceMinor) {
      setError("El monto supera tu saldo disponible.");
      return;
    }

    startTransition(async () => {
      const res = await requestWithdrawalAction({
        amountMinor,
        payoutMethod,
        accountHolder,
        bankName,
        accountNumber,
        notes: notes.trim() || undefined,
      });

      if (!res.ok) {
        setError(res.error.message);
        return;
      }

      setSuccessMsg("Solicitud de retiro enviada. Administración procesará tu transferencia.");
      setNotes("");
      router.refresh();
    });
  };

  if (availableBalanceMinor < 100) {
    return (
      <div className="rounded-lg border bg-muted/20 p-4 text-xs text-muted-foreground">
        Necesitas al menos <strong>$1.00 USD</strong> de saldo disponible para solicitar un retiro.
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4 rounded-lg border p-5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">Solicitar retiro de fondos</h2>
        <button
          type="button"
          onClick={() => setAmountUsd((availableBalanceMinor / 100).toFixed(2))}
          className="text-xs underline text-muted-foreground hover:text-foreground"
        >
          Retirar todo (\${(availableBalanceMinor / 100).toFixed(2)} USD)
        </button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label className="block text-xs font-medium">Monto a retirar (USD)</label>
          <input
            type="number"
            step="0.01"
            min="1"
            max={(availableBalanceMinor / 100).toFixed(2)}
            required
            value={amountUsd}
            onChange={(e) => setAmountUsd(e.target.value)}
            className="w-full rounded border bg-background px-3 py-1.5 text-sm"
          />
        </div>

        <div className="space-y-1">
          <label className="block text-xs font-medium">Método de cobro</label>
          <select
            value={payoutMethod}
            onChange={(e) =>
              setPayoutMethod(
                e.target.value as "bank_transfer_bo" | "qr_bolivia" | "bank_transfer_intl"
              )
            }
            className="w-full rounded border bg-background px-3 py-1.5 text-sm"
          >
            <option value="bank_transfer_bo">Transferencia Bancaria Bolivia</option>
            <option value="qr_bolivia">QR Bolivia (Simple)</option>
            <option value="bank_transfer_intl">Transferencia Internacional / SWIFT</option>
          </select>
        </div>

        <div className="space-y-1">
          <label className="block text-xs font-medium">Titular de la cuenta</label>
          <input
            type="text"
            required
            value={accountHolder}
            onChange={(e) => setAccountHolder(e.target.value)}
            placeholder="Nombre completo del beneficiario"
            className="w-full rounded border bg-background px-3 py-1.5 text-sm"
          />
        </div>

        <div className="space-y-1">
          <label className="block text-xs font-medium">Banco o billetera</label>
          <input
            type="text"
            required
            value={bankName}
            onChange={(e) => setBankName(e.target.value)}
            placeholder="Ej. Banco Unión, BNB, Mercantil, Wise"
            className="w-full rounded border bg-background px-3 py-1.5 text-sm"
          />
        </div>
      </div>

      <div className="space-y-1">
        <label className="block text-xs font-medium">
          Número de cuenta / Teléfono o referencia para QR
        </label>
        <input
          type="text"
          required
          value={accountNumber}
          onChange={(e) => setAccountNumber(e.target.value)}
          placeholder="Número de cuenta, CI/NIT o instrucciones"
          className="w-full rounded border bg-background px-3 py-1.5 text-sm"
        />
      </div>

      <div className="space-y-1">
        <label className="block text-xs font-medium">Notas adicionales (opcional)</label>
        <input
          type="text"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Ej. Cuenta en bolivianos / tipo caja de ahorro"
          className="w-full rounded border bg-background px-3 py-1.5 text-sm"
        />
      </div>

      {error && (
        <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </p>
      )}
      {successMsg && (
        <p className="rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
          {successMsg}
        </p>
      )}

      <button
        type="submit"
        disabled={isPending}
        className="rounded bg-foreground px-4 py-2 text-xs font-medium text-background disabled:opacity-50"
      >
        {isPending ? "Enviando solicitud..." : "Solicitar retiro"}
      </button>
    </form>
  );
}
`,

  "src/app/(dashboard)/wallet/page.tsx": `import Link from "next/link";
import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { WithdrawalRequestForm } from "@/components/wallet/WithdrawalRequestForm";

export const dynamic = "force-dynamic";

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  pending: { label: "Pendiente", cls: "bg-amber-100 text-amber-800" },
  processing: { label: "En proceso", cls: "bg-blue-100 text-blue-800" },
  paid: { label: "Pagado", cls: "bg-emerald-100 text-emerald-800" },
  rejected: { label: "Rechazado", cls: "bg-red-100 text-red-800" },
  cancelled: { label: "Cancelado", cls: "bg-muted text-muted-foreground" },
};

const METHOD_LABEL: Record<string, string> = {
  bank_transfer_bo: "Transferencia Bolivia",
  qr_bolivia: "QR Bolivia",
  bank_transfer_intl: "Transferencia Internacional",
};

export default async function WalletPage() {
  const supabase = await createServerSupabaseClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect("/login");

  const userId = userData.user.id;
  const admin = createAdminSupabaseClient();

  const { data: freelancerContracts } = await admin
    .from("contracts")
    .select("id")
    .eq("freelancer_id", userId);

  const contractIds = (freelancerContracts ?? []).map((c) => c.id as string);

  const [ledgerRes, withdrawalsRes] = await Promise.all([
    contractIds.length > 0
      ? admin
          .from("ledger_entries")
          .select("id, contract_id, milestone_id, amount_minor, currency_code, created_at")
          .in("contract_id", contractIds)
          .eq("account_type", "freelancer_payable")
          .eq("entry_type", "credit")
          .order("created_at", { ascending: false })
          .limit(50)
      : Promise.resolve({ data: [] }),
    admin
      .from("withdrawal_requests")
      .select(
        "id, amount_minor, currency_code, payout_method, payout_details, status, payout_reference, admin_notes, created_at, processed_at"
      )
      .eq("freelancer_id", userId)
      .order("created_at", { ascending: false })
      .limit(50),
  ]);

  const earnings = ledgerRes.data ?? [];
  const withdrawals = withdrawalsRes.data ?? [];

  const totalEarnedMinor = earnings.reduce((acc, row) => acc + Number(row.amount_minor ?? 0), 0);
  const totalPaidMinor = withdrawals
    .filter((w) => w.status === "paid")
    .reduce((acc, row) => acc + Number(row.amount_minor ?? 0), 0);
  const totalPendingMinor = withdrawals
    .filter((w) => w.status === "pending" || w.status === "processing")
    .reduce((acc, row) => acc + Number(row.amount_minor ?? 0), 0);
  const availableBalanceMinor = Math.max(0, totalEarnedMinor - totalPaidMinor - totalPendingMinor);

  return (
    <main className="mx-auto max-w-5xl space-y-8 px-4 py-10">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold">Billetera y Retiros</h1>
        <p className="text-sm text-muted-foreground">
          Saldo calculado directamente sobre tus hitos liberados en el libro contable (0% comisión).
        </p>
      </div>

      {/* KPIs */}
      <section className="grid gap-3 sm:grid-cols-4">
        <div className="rounded-lg border p-4">
          <p className="text-xs text-muted-foreground">Saldo disponible</p>
          <p className="mt-1 text-2xl font-bold text-emerald-700">
            \${(availableBalanceMinor / 100).toFixed(2)} USD
          </p>
        </div>
        <div className="rounded-lg border p-4">
          <p className="text-xs text-muted-foreground">Retiros en proceso</p>
          <p className="mt-1 text-2xl font-bold">
            \${(totalPendingMinor / 100).toFixed(2)} USD
          </p>
        </div>
        <div className="rounded-lg border p-4">
          <p className="text-xs text-muted-foreground">Total retirado</p>
          <p className="mt-1 text-2xl font-bold">
            \${(totalPaidMinor / 100).toFixed(2)} USD
          </p>
        </div>
        <div className="rounded-lg border p-4">
          <p className="text-xs text-muted-foreground">Ganancias históricas</p>
          <p className="mt-1 text-2xl font-bold">
            \${(totalEarnedMinor / 100).toFixed(2)} USD
          </p>
        </div>
      </section>

      {/* Formulario de retiro */}
      <WithdrawalRequestForm availableBalanceMinor={availableBalanceMinor} />

      {/* Historial de retiros */}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Tus solicitudes de retiro ({withdrawals.length})</h2>
        {withdrawals.length === 0 ? (
          <p className="rounded-lg border p-4 text-sm text-muted-foreground">
            Aún no has solicitado ningún retiro.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-left text-xs">
              <thead className="border-b bg-muted/50 text-muted-foreground">
                <tr>
                  <th className="px-3 py-2">Fecha</th>
                  <th className="px-3 py-2">Monto</th>
                  <th className="px-3 py-2">Método</th>
                  <th className="px-3 py-2">Estado</th>
                  <th className="px-3 py-2">Referencia / Notas</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {withdrawals.map((w) => {
                  const badge = STATUS_BADGE[w.status as string] ?? STATUS_BADGE.pending;
                  return (
                    <tr key={w.id}>
                      <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">
                        {new Date(w.created_at).toLocaleString("es-BO")}
                      </td>
                      <td className="px-3 py-2 font-semibold">
                        \${(Number(w.amount_minor) / 100).toFixed(2)} {w.currency_code}
                      </td>
                      <td className="px-3 py-2">
                        {METHOD_LABEL[w.payout_method as string] ?? w.payout_method}
                      </td>
                      <td className="px-3 py-2">
                        <span className={\`rounded px-2 py-0.5 text-[11px] font-medium \${badge.cls}\`}>
                          {badge.label}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">
                        {w.payout_reference ? \`Ref: \${w.payout_reference}\` : ""}
                        {w.admin_notes ? \` \${w.admin_notes}\` : !w.payout_reference ? "—" : ""}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Historial de ingresos */}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Ingresos liberados ({earnings.length})</h2>
        {earnings.length === 0 ? (
          <p className="rounded-lg border p-4 text-sm text-muted-foreground">
            Todavía no tienes hitos liberados como freelancer.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-left text-xs">
              <thead className="border-b bg-muted/50 text-muted-foreground">
                <tr>
                  <th className="px-3 py-2">Fecha</th>
                  <th className="px-3 py-2">Contrato</th>
                  <th className="px-3 py-2">Monto acreditado</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {earnings.map((e) => (
                  <tr key={e.id}>
                    <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">
                      {new Date(e.created_at).toLocaleString("es-BO")}
                    </td>
                    <td className="px-3 py-2">
                      <Link
                        href={\`/contracts/\${e.contract_id}\`}
                        className="underline hover:text-foreground"
                      >
                        Ver contrato
                      </Link>
                    </td>
                    <td className="px-3 py-2 font-semibold text-emerald-700">
                      +\${(Number(e.amount_minor) / 100).toFixed(2)} {e.currency_code}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
`,

  "src/components/admin/WithdrawalAdminCard.tsx": `"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { processWithdrawalAction } from "@/modules/wallet/actions";

export interface PendingWithdrawalItem {
  id: string;
  freelancerName: string;
  amountMinor: number;
  currencyCode: string;
  payoutMethod: string;
  payoutDetails: {
    accountHolder?: string;
    bankName?: string;
    accountNumber?: string;
    notes?: string;
  };
  createdAt: string;
}

const METHOD_LABEL: Record<string, string> = {
  bank_transfer_bo: "Transferencia Bancaria Bolivia",
  qr_bolivia: "QR Bolivia",
  bank_transfer_intl: "Transferencia Internacional",
};

export function WithdrawalAdminCard({ item }: { item: PendingWithdrawalItem }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [payoutReference, setPayoutReference] = useState("");
  const [adminNotes, setAdminNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  const handleAction = (decision: "paid" | "rejected") => {
    setError(null);
    startTransition(async () => {
      const res = await processWithdrawalAction({
        withdrawalId: item.id,
        decision,
        payoutReference: decision === "paid" ? payoutReference.trim() : undefined,
        adminNotes: adminNotes.trim() || undefined,
      });

      if (!res.ok) {
        setError(res.error.message);
        return;
      }

      router.refresh();
    });
  };

  return (
    <div className="space-y-3 rounded-lg border bg-background p-4 text-sm shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="font-semibold">{item.freelancerName}</span>
            <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
              Retiro pendiente
            </span>
          </div>
          <p className="text-xs text-muted-foreground">
            Método: <strong className="text-foreground">{METHOD_LABEL[item.payoutMethod] ?? item.payoutMethod}</strong> ·
            Solicitado: {new Date(item.createdAt).toLocaleString("es-BO")}
          </p>
        </div>
        <span className="text-base font-bold">
          \${(item.amountMinor / 100).toFixed(2)} {item.currencyCode}
        </span>
      </div>

      <div className="grid gap-1 rounded border bg-muted/30 p-3 text-xs sm:grid-cols-2">
        <p><strong>Titular:</strong> {item.payoutDetails.accountHolder ?? "—"}</p>
        <p><strong>Banco:</strong> {item.payoutDetails.bankName ?? "—"}</p>
        <p><strong>Cuenta / QR:</strong> {item.payoutDetails.accountNumber ?? "—"}</p>
        {item.payoutDetails.notes && (
          <p><strong>Notas:</strong> {item.payoutDetails.notes}</p>
        )}
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <input
          type="text"
          value={payoutReference}
          onChange={(e) => setPayoutReference(e.target.value)}
          placeholder="Referencia bancaria / Nro. comprobante (para marcar pagado)"
          className="rounded border bg-background px-2.5 py-1.5 text-xs"
        />
        <input
          type="text"
          value={adminNotes}
          onChange={(e) => setAdminNotes(e.target.value)}
          placeholder="Notas para el freelancer (opcional / motivo de rechazo)"
          className="rounded border bg-background px-2.5 py-1.5 text-xs"
        />
      </div>

      {error && (
        <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={isPending}
          onClick={() => handleAction("paid")}
          className="rounded bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          {isPending ? "Procesando..." : "Marcar como pagado"}
        </button>
        <button
          type="button"
          disabled={isPending}
          onClick={() => handleAction("rejected")}
          className="rounded border border-red-300 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
        >
          Rechazar retiro
        </button>
      </div>
    </div>
  );
}
`,

  "src/app/(dashboard)/admin/page.tsx": `import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import {
  BoliviaPaymentCard,
  type PendingBoliviaTxItem,
} from "@/components/admin/BoliviaPaymentCard";
import {
  DisputeResolutionCard,
  type OpenDisputeItem,
} from "@/components/admin/DisputeResolutionCard";
import {
  WithdrawalAdminCard,
  type PendingWithdrawalItem,
} from "@/components/admin/WithdrawalAdminCard";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const supabase = await createServerSupabaseClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect("/login");

  const { data: profile } = await supabase
    .from("profiles")
    .select("is_admin")
    .eq("id", userData.user.id)
    .single();

  if (!profile?.is_admin) {
    return (
      <main className="mx-auto max-w-2xl px-4 py-12">
        <p className="rounded border p-4 text-sm text-red-600">
          Acceso restringido: se requiere rol de administrador.
        </p>
      </main>
    );
  }

  const admin = createAdminSupabaseClient();

  const [pendingTxRes, disputesRes, withdrawalsRes, auditRes, contractsRes, releasedLedgerRes] =
    await Promise.all([
      admin
        .from("payment_transactions")
        .select(
          "id, contract_id, milestone_id, actor_profile_id, provider, provider_tx_ref, amount_minor, local_amount_minor, local_currency_code, exchange_rate_micros, proof_storage_path, created_at"
        )
        .eq("status", "pending_verification")
        .order("created_at", { ascending: true })
        .limit(50),
      admin
        .from("disputes")
        .select("id, contract_id, milestone_id, opened_by_profile_id, reason, status, created_at")
        .in("status", ["open", "under_review"])
        .order("created_at", { ascending: true })
        .limit(50),
      admin
        .from("withdrawal_requests")
        .select("id, freelancer_id, amount_minor, currency_code, payout_method, payout_details, created_at")
        .in("status", ["pending", "processing"])
        .order("created_at", { ascending: true })
        .limit(50),
      admin
        .from("audit_logs")
        .select("id, actor_id, entity_type, entity_id, action, from_state, to_state, created_at")
        .order("created_at", { ascending: false })
        .limit(15),
      admin.from("contracts").select("id, status"),
      admin
        .from("ledger_entries")
        .select("amount_minor")
        .eq("account_type", "freelancer_payable")
        .eq("entry_type", "credit"),
    ]);

  const pendingTxs = pendingTxRes.data ?? [];
  const openDisputes = disputesRes.data ?? [];
  const pendingWithdrawals = withdrawalsRes.data ?? [];
  const auditLogs = auditRes.data ?? [];

  const milestoneIds = Array.from(
    new Set([
      ...pendingTxs.map((t) => t.milestone_id).filter((id): id is string => Boolean(id)),
      ...openDisputes.map((d) => d.milestone_id),
    ])
  );

  const profileIds = Array.from(
    new Set([
      ...pendingTxs.map((t) => t.actor_profile_id),
      ...openDisputes.map((d) => d.opened_by_profile_id),
      ...pendingWithdrawals.map((w) => w.freelancer_id),
      ...auditLogs.map((a) => a.actor_id).filter((id): id is string => Boolean(id)),
    ])
  );

  const [milestonesRes, profilesRes] = await Promise.all([
    milestoneIds.length > 0
      ? admin.from("milestones").select("id, title, amount_minor").in("id", milestoneIds)
      : Promise.resolve({ data: [] }),
    profileIds.length > 0
      ? admin.from("profiles").select("id, full_name").in("id", profileIds)
      : Promise.resolve({ data: [] }),
  ]);

  const milestoneMap = new Map(
    (milestonesRes.data ?? []).map((m) => [m.id as string, m])
  );
  const profileMap = new Map(
    (profilesRes.data ?? []).map((p) => [p.id as string, p.full_name as string])
  );

  const pendingItems: PendingBoliviaTxItem[] = pendingTxs.map((tx) => ({
    id: tx.id,
    contractId: tx.contract_id,
    milestoneTitle: (tx.milestone_id ? milestoneMap.get(tx.milestone_id)?.title : null) ?? "Hito",
    payerName: profileMap.get(tx.actor_profile_id) ?? "Cliente",
    provider: tx.provider,
    providerTxRef: tx.provider_tx_ref,
    amountMinor: tx.amount_minor,
    localAmountMinor: tx.local_amount_minor,
    localCurrencyCode: tx.local_currency_code,
    exchangeRateMicros: tx.exchange_rate_micros,
    proofStoragePath: tx.proof_storage_path,
    createdAt: tx.created_at,
  }));

  const disputeItems: OpenDisputeItem[] = openDisputes.map((d) => {
    const ms = milestoneMap.get(d.milestone_id);
    return {
      id: d.id,
      contractId: d.contract_id,
      milestoneTitle: ms?.title ?? "Hito en disputa",
      milestoneAmountMinor: ms?.amount_minor ?? 0,
      openedByName: profileMap.get(d.opened_by_profile_id) ?? "Usuario",
      reason: d.reason,
      status: d.status,
      createdAt: d.created_at,
    };
  });

  const withdrawalItems: PendingWithdrawalItem[] = pendingWithdrawals.map((w) => ({
    id: w.id,
    freelancerName: profileMap.get(w.freelancer_id) ?? "Freelancer",
    amountMinor: Number(w.amount_minor),
    currencyCode: w.currency_code ?? "USD",
    payoutMethod: w.payout_method,
    payoutDetails: (w.payout_details ?? {}) as PendingWithdrawalItem["payoutDetails"],
    createdAt: w.created_at,
  }));

  const allContracts = contractsRes.data ?? [];
  const activeOrCompletedCount = allContracts.filter(
    (c) => c.status === "active" || c.status === "completed"
  ).length;
  const totalReleasedMinor = (releasedLedgerRes.data ?? []).reduce(
    (acc, row) => acc + Number(row.amount_minor ?? 0),
    0
  );

  return (
    <main className="mx-auto max-w-5xl space-y-8 px-4 py-10">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold">Panel de Administración</h1>
        <p className="text-sm text-muted-foreground">
          Conciliación QR Bolivia, disputas, retiros de freelancers y auditoría financiera.
        </p>
      </div>

      {/* KPIs */}
      <section className="grid gap-3 sm:grid-cols-5">
        <div className="rounded-lg border p-4">
          <p className="text-xs text-muted-foreground">Pagos QR pendientes</p>
          <p className="mt-1 text-2xl font-bold">{pendingItems.length}</p>
        </div>
        <div className="rounded-lg border p-4">
          <p className="text-xs text-muted-foreground">Disputas abiertas</p>
          <p className="mt-1 text-2xl font-bold">{disputeItems.length}</p>
        </div>
        <div className="rounded-lg border p-4">
          <p className="text-xs text-muted-foreground">Retiros pendientes</p>
          <p className="mt-1 text-2xl font-bold">{withdrawalItems.length}</p>
        </div>
        <div className="rounded-lg border p-4">
          <p className="text-xs text-muted-foreground">Contratos activos/cerrados</p>
          <p className="mt-1 text-2xl font-bold">{activeOrCompletedCount}</p>
        </div>
        <div className="rounded-lg border p-4">
          <p className="text-xs text-muted-foreground">Volumen liberado</p>
          <p className="mt-1 text-2xl font-bold">\${(totalReleasedMinor / 100).toFixed(2)} USD</p>
        </div>
      </section>

      {/* Sección 1: Pagos QR Bolivia */}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">
          1. Conciliación QR Bolivia ({pendingItems.length})
        </h2>
        {pendingItems.length === 0 ? (
          <p className="rounded-lg border p-4 text-sm text-muted-foreground">
            Sin transacciones pendientes por verificar.
          </p>
        ) : (
          <div className="space-y-3">
            {pendingItems.map((tx) => (
              <BoliviaPaymentCard key={tx.id} tx={tx} />
            ))}
          </div>
        )}
      </section>

      {/* Sección 2: Disputas */}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">
          2. Disputas abiertas ({disputeItems.length})
        </h2>
        {disputeItems.length === 0 ? (
          <p className="rounded-lg border p-4 text-sm text-muted-foreground">
            No hay disputas pendientes de resolución.
          </p>
        ) : (
          <div className="space-y-4">
            {disputeItems.map((dispute) => (
              <DisputeResolutionCard key={dispute.id} dispute={dispute} />
            ))}
          </div>
        )}
      </section>

      {/* Sección 3: Retiros de Freelancers */}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">
          3. Retiros de Freelancers pendientes ({withdrawalItems.length})
        </h2>
        {withdrawalItems.length === 0 ? (
          <p className="rounded-lg border p-4 text-sm text-muted-foreground">
            No hay solicitudes de retiro pendientes.
          </p>
        ) : (
          <div className="space-y-3">
            {withdrawalItems.map((item) => (
              <WithdrawalAdminCard key={item.id} item={item} />
            ))}
          </div>
        )}
      </section>

      {/* Sección 4: Auditoría reciente */}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">4. Auditoría reciente (últimos 15 eventos)</h2>
        {auditLogs.length === 0 ? (
          <p className="rounded-lg border p-4 text-sm text-muted-foreground">
            Aún no hay eventos registrados en audit_logs.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-left text-xs">
              <thead className="border-b bg-muted/50 text-muted-foreground">
                <tr>
                  <th className="px-3 py-2">Fecha</th>
                  <th className="px-3 py-2">Actor</th>
                  <th className="px-3 py-2">Acción</th>
                  <th className="px-3 py-2">Entidad</th>
                  <th className="px-3 py-2">Transición</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">
                      {new Date(log.created_at).toLocaleString("es-BO")}
                    </td>
                    <td className="px-3 py-2">
                      {log.actor_id ? profileMap.get(log.actor_id) ?? log.actor_id.slice(0, 8) : "Sistema"}
                    </td>
                    <td className="px-3 py-2 font-medium">{log.action}</td>
                    <td className="px-3 py-2 text-muted-foreground">{log.entity_type}</td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {log.from_state || "—"} → {log.to_state || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
`,

  "src/components/layout/Navbar.tsx": `"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { NotificationBell } from "@/components/notifications/NotificationBell";

export function Navbar() {
  const router = useRouter();
  const [userId, setUserId] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    const supabase = createBrowserSupabaseClient();

    const loadAdminFlag = async (uid: string | null) => {
      if (!uid) {
        setIsAdmin(false);
        return;
      }
      const { data } = await supabase
        .from("profiles")
        .select("is_admin")
        .eq("id", uid)
        .single();
      setIsAdmin(Boolean(data?.is_admin));
    };

    supabase.auth.getUser().then(({ data }) => {
      const uid = data.user?.id ?? null;
      setUserId(uid);
      setUserEmail(data.user?.email ?? null);
      void loadAdminFlag(uid);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      const uid = session?.user?.id ?? null;
      setUserId(uid);
      setUserEmail(session?.user?.email ?? null);
      void loadAdminFlag(uid);
    });

    return () => {
      sub.subscription.unsubscribe();
    };
  }, []);

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    const supabase = createBrowserSupabaseClient();
    await supabase.auth.signOut();
    setUserId(null);
    setUserEmail(null);
    setIsAdmin(false);
    setLoggingOut(false);
    router.push("/login");
    router.refresh();
  };

  return (
    <header className="border-b bg-background">
      <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
        <div className="flex items-center gap-5">
          <Link href="/" className="text-sm font-bold tracking-tight">
            Marketplace Latam
          </Link>
          <nav className="hidden items-center gap-4 text-xs text-muted-foreground sm:flex">
            <Link href="/projects" className="hover:text-foreground">
              Requerimientos
            </Link>
            <Link href="/freelancers" className="hover:text-foreground">
              Talento
            </Link>
            <Link href="/projects/new" className="hover:text-foreground">
              Publicar
            </Link>
            <Link href="/contracts" className="hover:text-foreground">
              Contratos
            </Link>
            <Link href="/wallet" className="hover:text-foreground">
              Billetera
            </Link>
            <Link href="/settings/context" className="hover:text-foreground">
              Perfil y Empresas
            </Link>
            {isAdmin && (
              <Link href="/admin" className="font-medium text-foreground hover:underline">
                Admin
              </Link>
            )}
          </nav>
        </div>

        <div className="flex items-center gap-3">
          {userId && userEmail ? (
            <>
              <NotificationBell userId={userId} />
              <span className="hidden text-xs text-muted-foreground md:inline">
                {userEmail}
              </span>
              <button
                type="button"
                disabled={loggingOut}
                onClick={handleLogout}
                className="rounded border px-2.5 py-1 text-xs font-medium hover:bg-muted disabled:opacity-50"
              >
                {loggingOut ? "Saliendo..." : "Cerrar sesión"}
              </button>
            </>
          ) : (
            <Link
              href="/login"
              className="rounded bg-foreground px-3 py-1.5 text-xs font-medium text-background"
            >
              Iniciar sesión
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}
`,
};

for (const [relativePath, content] of Object.entries(files)) {
  const fullPath = path.resolve(process.cwd(), relativePath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content, "utf8");
  console.log("✔ Creado/Actualizado:", relativePath);
}

console.log("\n[Wallet & Retiros] Total de archivos escritos:", Object.keys(files).length);