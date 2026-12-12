import { redirect } from "next/navigation";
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
          <p className="mt-1 text-2xl font-bold">${(totalReleasedMinor / 100).toFixed(2)} USD</p>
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
