import Link from "next/link";
import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { WithdrawalRequestForm } from "@/components/wallet/WithdrawalRequestForm";
import { WalletRealtimeSync } from "@/components/wallet/WalletRealtimeSync";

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

  await admin
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("recipient_id", userId)
    .in("event_type", ["withdrawal_paid", "withdrawal_rejected"])
    .is("read_at", null);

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
      <WalletRealtimeSync userId={userId} />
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
            ${(availableBalanceMinor / 100).toFixed(2)} USD
          </p>
        </div>
        <div className="rounded-lg border p-4">
          <p className="text-xs text-muted-foreground">Retiros en proceso</p>
          <p className="mt-1 text-2xl font-bold">
            ${(totalPendingMinor / 100).toFixed(2)} USD
          </p>
        </div>
        <div className="rounded-lg border p-4">
          <p className="text-xs text-muted-foreground">Total retirado</p>
          <p className="mt-1 text-2xl font-bold">
            ${(totalPaidMinor / 100).toFixed(2)} USD
          </p>
        </div>
        <div className="rounded-lg border p-4">
          <p className="text-xs text-muted-foreground">Ganancias históricas</p>
          <p className="mt-1 text-2xl font-bold">
            ${(totalEarnedMinor / 100).toFixed(2)} USD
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
                        ${(Number(w.amount_minor) / 100).toFixed(2)} {w.currency_code}
                      </td>
                      <td className="px-3 py-2">
                        {METHOD_LABEL[w.payout_method as string] ?? w.payout_method}
                      </td>
                      <td className="px-3 py-2">
                        <span className={`rounded px-2 py-0.5 text-[11px] font-medium ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">
                        {w.payout_reference ? `Ref: ${w.payout_reference}` : ""}
                        {w.admin_notes ? ` ${w.admin_notes}` : !w.payout_reference ? "—" : ""}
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
                        href={`/contracts/${e.contract_id}`}
                        className="underline hover:text-foreground"
                      >
                        Ver contrato
                      </Link>
                    </td>
                    <td className="px-3 py-2 font-semibold text-emerald-700">
                      +${(Number(e.amount_minor) / 100).toFixed(2)} {e.currency_code}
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
