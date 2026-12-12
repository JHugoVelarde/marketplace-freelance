import fs from "node:fs";
import path from "node:path";

const files = {
  "src/modules/admin/actions.ts": `"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { DomainError, toActionError, type ActionResult } from "@/lib/errors";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { notifyEvent } from "@/modules/notifications/service";
import {
  requireAdminUser,
  resolveDisputeSchema,
  validateDisputeSplitAmounts,
  verifyBoliviaFundingTx,
} from "./service";

const verifyPaymentSchema = z
  .object({
    transactionId: z.string().uuid(),
    approve: z.boolean(),
    rejectionReason: z.string().trim().max(500).optional(),
  })
  .strict();

const proofSignedUrlSchema = z
  .object({
    storagePath: z.string().min(3).max(500),
    download: z.boolean().optional(),
  })
  .strict();

export async function getAdminProofSignedUrlAction(
  rawInput: unknown
): Promise<ActionResult<{ signedUrl: string }>> {
  try {
    const parsed = proofSignedUrlSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError("VALIDATION_ERROR", "Ruta de comprobante inválida.");
    }

    const supabase = await createServerSupabaseClient();
    await requireAdminUser(supabase);

    const admin = createAdminSupabaseClient();
    const { data, error } = await admin.storage
      .from("payment-proofs")
      .createSignedUrl(
        parsed.data.storagePath,
        900,
        parsed.data.download ? { download: true } : undefined
      );

    if (error || !data?.signedUrl) {
      throw new DomainError("INTERNAL_ERROR", "No se pudo generar el enlace del comprobante.");
    }

    return { ok: true, data: { signedUrl: data.signedUrl } };
  } catch (err) {
    return toActionError(err);
  }
}

export async function verifyBoliviaPaymentAction(
  rawInput: unknown
): Promise<ActionResult<{ transactionId: string; status: string }>> {
  try {
    const parsed = verifyPaymentSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError("VALIDATION_ERROR", "Datos de verificación inválidos.");
    }

    const supabase = await createServerSupabaseClient();
    const adminUser = await requireAdminUser(supabase);
    const admin = createAdminSupabaseClient();

    const { data: tx, error: txErr } = await admin
      .from("payment_transactions")
      .select("id, contract_id, milestone_id, actor_profile_id, amount_minor, status, provider_tx_ref")
      .eq("id", parsed.data.transactionId)
      .single();

    if (txErr || !tx) {
      throw new DomainError("NOT_FOUND", "Transacción no encontrada.");
    }

    const { data: contract } = await admin
      .from("contracts")
      .select("id, freelancer_id, client_profile_id")
      .eq("id", tx.contract_id)
      .single();

    const { data: milestone } = tx.milestone_id
      ? await admin
          .from("milestones")
          .select("id, title")
          .eq("id", tx.milestone_id)
          .single()
      : { data: null };

    const result = await verifyBoliviaFundingTx(
      supabase,
      parsed.data.transactionId,
      parsed.data.approve
    );

    const milestoneTitle = milestone?.title ?? "el hito";

    if (parsed.data.approve) {
      if (contract?.freelancer_id) {
        await notifyEvent({
          recipientId: contract.freelancer_id,
          eventType: "milestone_funded",
          title: "Hito fondeado (QR verificado)",
          body: \`El pago de "\${milestoneTitle}" fue verificado por administración. Ya puedes iniciar y subir entregables.\`,
          entityType: "contract",
          entityId: tx.contract_id,
        }).catch(() => undefined);
      }

      await notifyEvent({
        recipientId: tx.actor_profile_id,
        eventType: "payment_verified",
        title: "Comprobante QR aprobado",
        body: \`Tu pago para "\${milestoneTitle}" (ref. \${tx.provider_tx_ref ?? tx.id.slice(0, 8)}) fue verificado y acreditado al contrato.\`,
        entityType: "contract",
        entityId: tx.contract_id,
      }).catch(() => undefined);
    } else {
      const reason =
        parsed.data.rejectionReason && parsed.data.rejectionReason.length > 0
          ? parsed.data.rejectionReason
          : "El comprobante no pudo ser conciliado en cuenta bancaria.";

      await admin.from("audit_logs").insert({
        actor_id: adminUser.id,
        entity_type: "payment_transaction",
        entity_id: tx.id,
        action: "payment_rejected",
        from_state: "pending_verification",
        to_state: "failed",
        payload: { reason, provider_tx_ref: tx.provider_tx_ref },
      });

      await notifyEvent({
        recipientId: tx.actor_profile_id,
        eventType: "payment_rejected",
        title: "Comprobante QR rechazado",
        body: \`Tu comprobante para "\${milestoneTitle}" fue rechazado: \${reason}\`,
        entityType: "contract",
        entityId: tx.contract_id,
      }).catch(() => undefined);
    }

    revalidatePath("/admin");
    revalidatePath(\`/contracts/\${tx.contract_id}\`);
    return {
      ok: true,
      data: {
        transactionId: tx.id,
        status: result.status,
      },
    };
  } catch (err) {
    return toActionError(err);
  }
}

export async function resolveDisputeAction(
  rawInput: unknown
): Promise<ActionResult<{ disputeId: string; resolution: string }>> {
  try {
    const parsed = resolveDisputeSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError(
        "VALIDATION_ERROR",
        "Revisa los montos y el resumen de resolución (mínimo 15 caracteres).",
        parsed.error.flatten().fieldErrors
      );
    }

    const supabase = await createServerSupabaseClient();
    const adminUser = await requireAdminUser(supabase);
    const admin = createAdminSupabaseClient();

    const { data: dispute, error: dispErr } = await admin
      .from("disputes")
      .select("id, contract_id, milestone_id, status")
      .eq("id", parsed.data.disputeId)
      .single();

    if (dispErr || !dispute) {
      throw new DomainError("NOT_FOUND", "Disputa no encontrada.");
    }

    if (dispute.status !== "open" && dispute.status !== "under_review") {
      throw new DomainError("CONFLICT_STATE", "Esta disputa ya fue resuelta anteriormente.");
    }

    const { data: milestone, error: msErr } = await admin
      .from("milestones")
      .select("id, contract_id, title, amount_minor, currency_code, status")
      .eq("id", dispute.milestone_id)
      .single();

    if (msErr || !milestone) {
      throw new DomainError("NOT_FOUND", "Hito asociado a la disputa no encontrado.");
    }

    const { data: contract, error: cErr } = await admin
      .from("contracts")
      .select("id, project_id, freelancer_id, client_profile_id, organization_id")
      .eq("id", dispute.contract_id)
      .single();

    if (cErr || !contract) {
      throw new DomainError("NOT_FOUND", "Contrato asociado no encontrado.");
    }

    const { resolution, freelancerAwardMinor, clientRefundMinor, summary } = parsed.data;
    validateDisputeSplitAmounts(milestone.amount_minor, freelancerAwardMinor, clientRefundMinor);

    if (resolution === "resolved_release" && (freelancerAwardMinor !== milestone.amount_minor || clientRefundMinor !== 0)) {
      throw new DomainError("VALIDATION_ERROR", "La liberación total debe asignar 100% al freelancer.");
    }
    if (resolution === "resolved_refund" && (clientRefundMinor !== milestone.amount_minor || freelancerAwardMinor !== 0)) {
      throw new DomainError("VALIDATION_ERROR", "El reembolso total debe asignar 100% al cliente.");
    }
    if (resolution === "resolved_split" && (freelancerAwardMinor <= 0 || clientRefundMinor <= 0)) {
      throw new DomainError("VALIDATION_ERROR", "En una división (split), ambas partes deben recibir un monto mayor a 0.");
    }

    const nowIso = new Date().toISOString();

    if (freelancerAwardMinor > 0) {
      const payoutKey = \`dispute_payout_\${dispute.id}\`;
      const { data: payoutTx, error: pErr } = await admin
        .from("payment_transactions")
        .insert({
          contract_id: contract.id,
          milestone_id: milestone.id,
          actor_profile_id: adminUser.id,
          provider: "internal_ledger",
          idempotency_key: payoutKey,
          direction: "outbound_payout",
          amount_minor: freelancerAwardMinor,
          currency_code: milestone.currency_code,
          status: "succeeded",
          metadata: { dispute_id: dispute.id, resolution },
        })
        .select("id")
        .single();

      if (pErr || !payoutTx) {
        throw new DomainError("CONFLICT_STATE", "No se pudo registrar el pago al freelancer en el ledger.");
      }

      await admin.from("ledger_entries").insert([
        {
          transaction_id: payoutTx.id,
          contract_id: contract.id,
          milestone_id: milestone.id,
          account_type: "client_escrow",
          entry_type: "debit",
          amount_minor: freelancerAwardMinor,
          currency_code: milestone.currency_code,
          idempotency_key: payoutKey,
        },
        {
          transaction_id: payoutTx.id,
          contract_id: contract.id,
          milestone_id: milestone.id,
          account_type: "freelancer_payable",
          entry_type: "credit",
          amount_minor: freelancerAwardMinor,
          currency_code: milestone.currency_code,
          idempotency_key: payoutKey,
        },
      ]);
    }

    if (clientRefundMinor > 0) {
      const refundKey = \`dispute_refund_\${dispute.id}\`;
      const { data: refundTx, error: rErr } = await admin
        .from("payment_transactions")
        .insert({
          contract_id: contract.id,
          milestone_id: milestone.id,
          actor_profile_id: adminUser.id,
          provider: "internal_ledger",
          idempotency_key: refundKey,
          direction: "refund",
          amount_minor: clientRefundMinor,
          currency_code: milestone.currency_code,
          status: "refunded",
          metadata: { dispute_id: dispute.id, resolution },
        })
        .select("id")
        .single();

      if (rErr || !refundTx) {
        throw new DomainError("CONFLICT_STATE", "No se pudo registrar el reembolso al cliente en el ledger.");
      }

      await admin.from("ledger_entries").insert([
        {
          transaction_id: refundTx.id,
          contract_id: contract.id,
          milestone_id: milestone.id,
          account_type: "client_escrow",
          entry_type: "debit",
          amount_minor: clientRefundMinor,
          currency_code: milestone.currency_code,
          idempotency_key: refundKey,
        },
        {
          transaction_id: refundTx.id,
          contract_id: contract.id,
          milestone_id: milestone.id,
          account_type: "refund_pool",
          entry_type: "credit",
          amount_minor: clientRefundMinor,
          currency_code: milestone.currency_code,
          idempotency_key: refundKey,
        },
      ]);
    }

    const nextMilestoneStatus =
      resolution === "resolved_release"
        ? "released"
        : resolution === "resolved_refund"
          ? "refunded"
          : "partially_refunded";

    await admin
      .from("disputes")
      .update({
        status: resolution,
        freelancer_award_minor: freelancerAwardMinor,
        client_refund_minor: clientRefundMinor,
        resolution_summary: summary,
        resolved_by_admin_id: adminUser.id,
        resolved_at: nowIso,
      })
      .eq("id", dispute.id);

    await admin
      .from("milestones")
      .update({
        status: nextMilestoneStatus,
        released_at: nextMilestoneStatus === "released" ? nowIso : null,
      })
      .eq("id", milestone.id);

    const { data: allMilestones } = await admin
      .from("milestones")
      .select("status")
      .eq("contract_id", contract.id);

    const terminalStatuses = new Set(["released", "refunded", "partially_refunded"]);
    const remaining = (allMilestones ?? []).filter((m) => !terminalStatuses.has(m.status));

    if (remaining.length === 0) {
      const statuses = (allMilestones ?? []).map((m) => m.status);
      const allReleased = statuses.every((s) => s === "released");
      const allRefunded = statuses.every((s) => s === "refunded");

      const nextContractStatus = allReleased
        ? "completed"
        : allRefunded
          ? "refunded"
          : "partially_refunded";

      await admin
        .from("contracts")
        .update({
          status: nextContractStatus,
          completed_at: nextContractStatus === "completed" ? nowIso : null,
        })
        .eq("id", contract.id);

      if (nextContractStatus === "completed") {
        await admin
          .from("projects")
          .update({ status: "completed", updated_at: nowIso })
          .eq("id", contract.project_id);
      }
    } else {
      await admin
        .from("contracts")
        .update({ status: "active" })
        .eq("id", contract.id);
    }

    await admin.from("audit_logs").insert({
      actor_id: adminUser.id,
      entity_type: "dispute",
      entity_id: dispute.id,
      action: "dispute_resolved",
      from_state: dispute.status,
      to_state: resolution,
      payload: {
        milestone_id: milestone.id,
        freelancer_award_minor: freelancerAwardMinor,
        client_refund_minor: clientRefundMinor,
        summary,
      },
    });

    let clientRecipientId = contract.client_profile_id;
    if (!clientRecipientId && contract.organization_id) {
      const { data: org } = await admin
        .from("organizations")
        .select("created_by")
        .eq("id", contract.organization_id)
        .single();
      clientRecipientId = org?.created_by ?? null;
    }

    const notifBody = \`Disputa en "\${milestone.title}" resuelta (\${resolution}). Freelancer: $\${(freelancerAwardMinor / 100).toFixed(2)} USD · Cliente: $\${(clientRefundMinor / 100).toFixed(2)} USD.\`;

    await notifyEvent({
      recipientId: contract.freelancer_id,
      eventType: "dispute_resolved",
      title: "Disputa resuelta por administración",
      body: notifBody,
      entityType: "contract",
      entityId: contract.id,
    }).catch(() => undefined);

    if (clientRecipientId) {
      await notifyEvent({
        recipientId: clientRecipientId,
        eventType: "dispute_resolved",
        title: "Disputa resuelta por administración",
        body: notifBody,
        entityType: "contract",
        entityId: contract.id,
      }).catch(() => undefined);
    }

    revalidatePath("/admin");
    revalidatePath(\`/contracts/\${contract.id}\`);
    return {
      ok: true,
      data: {
        disputeId: dispute.id,
        resolution,
      },
    };
  } catch (err) {
    return toActionError(err);
  }
}
`,

  "src/components/admin/BoliviaPaymentCard.tsx": `"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  getAdminProofSignedUrlAction,
  verifyBoliviaPaymentAction,
} from "@/modules/admin/actions";

export interface PendingBoliviaTxItem {
  id: string;
  contractId: string;
  milestoneTitle: string;
  payerName: string;
  provider: string;
  providerTxRef: string | null;
  amountMinor: number;
  localAmountMinor: number | null;
  localCurrencyCode: string | null;
  exchangeRateMicros: number | null;
  proofStoragePath: string | null;
  createdAt: string;
}

export function BoliviaPaymentCard({ tx }: { tx: PendingBoliviaTxItem }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [showRejectBox, setShowRejectBox] = useState(false);
  const [rejectionReason, setRejectionReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [proofLoading, setProofLoading] = useState(false);

  const handleOpenProof = async (download: boolean) => {
    if (!tx.proofStoragePath || proofLoading) return;
    setProofLoading(true);
    setError(null);
    const res = await getAdminProofSignedUrlAction({
      storagePath: tx.proofStoragePath,
      download,
    });
    setProofLoading(false);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    window.open(res.data.signedUrl, "_blank", "noopener,noreferrer");
  };

  const handleDecision = (approve: boolean) => {
    setError(null);
    startTransition(async () => {
      const res = await verifyBoliviaPaymentAction({
        transactionId: tx.id,
        approve,
        rejectionReason: approve ? undefined : rejectionReason.trim() || undefined,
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
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{tx.providerTxRef ?? tx.id.slice(0, 8)}</span>
            <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
              Pendiente de verificación
            </span>
          </div>
          <p className="text-xs text-muted-foreground">
            Hito: <span className="font-medium text-foreground">{tx.milestoneTitle}</span> ·
            Cliente: <span className="font-medium text-foreground">{tx.payerName}</span>
          </p>
          <p className="text-xs text-muted-foreground">
            Monto: <span className="font-semibold text-foreground">\${(tx.amountMinor / 100).toFixed(2)} USD</span>
            {tx.localAmountMinor
              ? \` · \${(tx.localAmountMinor / 100).toFixed(2)} \${tx.localCurrencyCode ?? "BOB"}\`
              : ""}
            {tx.exchangeRateMicros
              ? \` (TC: \${(tx.exchangeRateMicros / 1_000_000).toFixed(2)})\`
              : ""}
          </p>
          <p className="text-[11px] text-muted-foreground">
            Creada: {new Date(tx.createdAt).toLocaleString("es-BO")} ·{" "}
            <Link href={\`/contracts/\${tx.contractId}\`} className="underline hover:text-foreground">
              Ver contrato
            </Link>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {tx.proofStoragePath ? (
            <>
              <button
                type="button"
                disabled={proofLoading}
                onClick={() => handleOpenProof(false)}
                className="rounded border px-3 py-1.5 text-xs font-medium hover:bg-muted disabled:opacity-50"
              >
                {proofLoading ? "Abriendo..." : "Ver comprobante"}
              </button>
              <button
                type="button"
                disabled={proofLoading}
                onClick={() => handleOpenProof(true)}
                className="rounded border px-3 py-1.5 text-xs font-medium hover:bg-muted disabled:opacity-50"
              >
                Descargar
              </button>
            </>
          ) : (
            <span className="rounded border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs text-amber-800">
              Sin comprobante adjunto aún
            </span>
          )}
        </div>
      </div>

      {error && (
        <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </p>
      )}

      {showRejectBox && (
        <div className="space-y-2 rounded border bg-muted/30 p-3">
          <label className="block text-xs font-medium">
            Motivo del rechazo (opcional, se notificará al cliente)
          </label>
          <textarea
            rows={2}
            value={rejectionReason}
            onChange={(e) => setRejectionReason(e.target.value)}
            placeholder="Ej. El monto transferido no coincide o el comprobante es ilegible."
            className="w-full rounded border bg-background px-2.5 py-1.5 text-xs"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isPending}
              onClick={() => handleDecision(false)}
              className="rounded bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50"
            >
              {isPending ? "Rechazando..." : "Confirmar rechazo"}
            </button>
            <button
              type="button"
              disabled={isPending}
              onClick={() => setShowRejectBox(false)}
              className="rounded border px-3 py-1.5 text-xs hover:bg-muted"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {!showRejectBox && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            disabled={isPending}
            onClick={() => handleDecision(true)}
            className="rounded bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {isPending ? "Procesando..." : "Aprobar y fondear hito"}
          </button>
          <button
            type="button"
            disabled={isPending}
            onClick={() => setShowRejectBox(true)}
            className="rounded border border-red-300 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
          >
            Rechazar comprobante
          </button>
        </div>
      )}
    </div>
  );
}
`,

  "src/components/admin/DisputeResolutionCard.tsx": `"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { resolveDisputeAction } from "@/modules/admin/actions";

export interface OpenDisputeItem {
  id: string;
  contractId: string;
  milestoneTitle: string;
  milestoneAmountMinor: number;
  openedByName: string;
  reason: string;
  status: string;
  createdAt: string;
}

type ResolutionMode = "resolved_release" | "resolved_refund" | "resolved_split";

export function DisputeResolutionCard({ dispute }: { dispute: OpenDisputeItem }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [resolution, setResolution] = useState<ResolutionMode>("resolved_release");
  const [freelancerMinor, setFreelancerMinor] = useState<number>(dispute.milestoneAmountMinor);
  const [clientMinor, setClientMinor] = useState<number>(0);
  const [splitUsdInput, setSplitUsdInput] = useState<string>(
    (Math.floor(dispute.milestoneAmountMinor / 2) / 100).toFixed(2)
  );
  const [summary, setSummary] = useState("");
  const [error, setError] = useState<string | null>(null);

  const handleModeChange = (mode: ResolutionMode) => {
    setResolution(mode);
    setError(null);
    if (mode === "resolved_release") {
      setFreelancerMinor(dispute.milestoneAmountMinor);
      setClientMinor(0);
    } else if (mode === "resolved_refund") {
      setFreelancerMinor(0);
      setClientMinor(dispute.milestoneAmountMinor);
    } else {
      const half = Math.floor(dispute.milestoneAmountMinor / 2);
      setFreelancerMinor(half);
      setClientMinor(dispute.milestoneAmountMinor - half);
      setSplitUsdInput((half / 100).toFixed(2));
    }
  };

  const handleSplitUsdChange = (value: string) => {
    setSplitUsdInput(value);
    const parsed = Number.parseFloat(value);
    if (Number.isNaN(parsed) || parsed < 0) return;
    const cents = Math.round(parsed * 100);
    const clamped = Math.max(0, Math.min(dispute.milestoneAmountMinor, cents));
    setFreelancerMinor(clamped);
    setClientMinor(dispute.milestoneAmountMinor - clamped);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const res = await resolveDisputeAction({
        disputeId: dispute.id,
        resolution,
        freelancerAwardMinor: freelancerMinor,
        clientRefundMinor: clientMinor,
        summary,
      });

      if (!res.ok) {
        setError(res.error.message);
        return;
      }

      router.refresh();
    });
  };

  const sumOk = freelancerMinor + clientMinor === dispute.milestoneAmountMinor;

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-4 rounded-lg border bg-background p-4 text-sm shadow-sm"
    >
      <div className="space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="font-semibold">{dispute.milestoneTitle}</span>
            <span className="rounded bg-red-100 px-2 py-0.5 text-xs font-medium text-red-800">
              {dispute.status === "open" ? "Abierta" : "En revisión"}
            </span>
          </div>
          <span className="font-semibold">
            \${(dispute.milestoneAmountMinor / 100).toFixed(2)} USD en disputa
          </span>
        </div>

        <p className="text-xs text-muted-foreground">
          Abierta por <span className="font-medium text-foreground">{dispute.openedByName}</span> ·{" "}
          {new Date(dispute.createdAt).toLocaleString("es-BO")} ·{" "}
          <Link href={\`/contracts/\${dispute.contractId}\`} className="underline hover:text-foreground">
            Ir al contrato
          </Link>
        </p>

        <div className="rounded border bg-muted/40 p-2.5 text-xs">
          <span className="font-medium">Motivo reportado:</span> {dispute.reason}
        </div>
      </div>

      <div className="space-y-2">
        <label className="block text-xs font-medium">Tipo de resolución</label>
        <div className="grid gap-2 sm:grid-cols-3">
          <button
            type="button"
            onClick={() => handleModeChange("resolved_release")}
            className={\`rounded border px-3 py-2 text-left text-xs transition \${
              resolution === "resolved_release"
                ? "border-foreground bg-foreground text-background"
                : "hover:bg-muted"
            }\`}
          >
            <div className="font-semibold">Liberar 100%</div>
            <div className="opacity-80">Todo al Freelancer</div>
          </button>

          <button
            type="button"
            onClick={() => handleModeChange("resolved_refund")}
            className={\`rounded border px-3 py-2 text-left text-xs transition \${
              resolution === "resolved_refund"
                ? "border-foreground bg-foreground text-background"
                : "hover:bg-muted"
            }\`}
          >
            <div className="font-semibold">Reembolsar 100%</div>
            <div className="opacity-80">Todo al Cliente</div>
          </button>

          <button
            type="button"
            onClick={() => handleModeChange("resolved_split")}
            className={\`rounded border px-3 py-2 text-left text-xs transition \${
              resolution === "resolved_split"
                ? "border-foreground bg-foreground text-background"
                : "hover:bg-muted"
            }\`}
          >
            <div className="font-semibold">Dividir (Split)</div>
            <div className="opacity-80">Reparto exacto en USD</div>
          </button>
        </div>
      </div>

      {resolution === "resolved_split" && (
        <div className="grid gap-3 rounded border bg-muted/30 p-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label className="block text-xs font-medium">Monto al Freelancer (USD)</label>
            <input
              type="number"
              step="0.01"
              min="0.01"
              max={((dispute.milestoneAmountMinor - 1) / 100).toFixed(2)}
              value={splitUsdInput}
              onChange={(e) => handleSplitUsdChange(e.target.value)}
              className="w-full rounded border bg-background px-2.5 py-1.5 text-xs"
            />
          </div>
          <div className="space-y-1">
            <label className="block text-xs font-medium">Reembolso al Cliente (automático)</label>
            <div className="rounded border bg-muted px-2.5 py-1.5 text-xs font-semibold">
              \${(clientMinor / 100).toFixed(2)} USD
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 rounded border bg-muted/20 px-3 py-2 text-xs">
        <span>
          Freelancer: <strong>\${(freelancerMinor / 100).toFixed(2)} USD</strong> · Cliente:{" "}
          <strong>\${(clientMinor / 100).toFixed(2)} USD</strong>
        </span>
        <span className={sumOk ? "font-medium text-emerald-700" : "font-medium text-red-600"}>
          Total: \${((freelancerMinor + clientMinor) / 100).toFixed(2)} / $
          {(dispute.milestoneAmountMinor / 100).toFixed(2)} USD {sumOk ? "✔" : "✖"}
        </span>
      </div>

      <div className="space-y-1">
        <label className="block text-xs font-medium">
          Dictamen / Resumen de resolución (mín. 15 caracteres)
        </label>
        <textarea
          required
          minLength={15}
          rows={3}
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
          placeholder="Explica la evidencia revisada y el criterio de la resolución..."
          className="w-full rounded border bg-background px-3 py-2 text-xs"
        />
      </div>

      {error && (
        <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={isPending || !sumOk || summary.trim().length < 15}
        className="rounded bg-foreground px-4 py-2 text-xs font-medium text-background disabled:opacity-50"
      >
        {isPending ? "Ejecutando resolución..." : "Ejecutar resolución y registrar en Ledger"}
      </button>
    </form>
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

  const [pendingTxRes, disputesRes, auditRes, contractsRes, releasedLedgerRes] = await Promise.all([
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
          Conciliación de pagos QR Bolivia, resolución de disputas y auditoría financiera.
        </p>
      </div>

      {/* KPIs */}
      <section className="grid gap-3 sm:grid-cols-4">
        <div className="rounded-lg border p-4">
          <p className="text-xs text-muted-foreground">Pagos QR pendientes</p>
          <p className="mt-1 text-2xl font-bold">{pendingItems.length}</p>
        </div>
        <div className="rounded-lg border p-4">
          <p className="text-xs text-muted-foreground">Disputas abiertas</p>
          <p className="mt-1 text-2xl font-bold">{disputeItems.length}</p>
        </div>
        <div className="rounded-lg border p-4">
          <p className="text-xs text-muted-foreground">Contratos activos / cerrados</p>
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

      {/* Sección 3: Auditoría reciente */}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">3. Auditoría reciente (últimos 15 eventos)</h2>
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
            <Link href="/projects/new" className="hover:text-foreground">
              Publicar
            </Link>
            <Link href="/contracts" className="hover:text-foreground">
              Contratos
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

console.log("\n[MOD-05 UI] Total de archivos escritos:", Object.keys(files).length);