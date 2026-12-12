import { notFound, redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  MilestoneActionsCard,
  type PendingFundingTx,
} from "@/components/contracts/MilestoneActionsCard";
import { ContractRealtimeSync } from "@/components/contracts/ContractRealtimeSync";
import {
  ConversationThread,
  type ThreadMessage,
} from "@/components/messaging/ConversationThread";
import { ReviewForm } from "@/components/reviews/ReviewForm";

export const dynamic = "force-dynamic";

export default async function ContractDetailPage({
  params,
}: {
  params: { id: string };
}) {
  const supabase = await createServerSupabaseClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect("/login");

  const { data: contract } = await supabase
    .from("contracts")
    .select("id, status, gross_amount_minor, freelancer_id, client_profile_id, organization_id")
    .eq("id", params.id)
    .single();

  if (!contract) notFound();

  // Marcar como leídas automáticamente las notificaciones de este contrato al entrar
  await supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("recipient_id", userData.user.id)
    .eq("entity_id", contract.id)
    .is("read_at", null);

  const [{ data: milestones }, { data: pendingTxs }, { data: conv }, { data: reviews }] =
    await Promise.all([
      supabase
        .from("milestones")
        .select("id, position, title, description, amount_minor, status, deliverable_notes, deliverable_paths")
        .eq("contract_id", contract.id)
        .order("position", { ascending: true }),
      supabase
        .from("payment_transactions")
        .select("id, milestone_id, provider, provider_tx_ref, local_amount_minor, local_currency_code, proof_storage_path, status")
        .eq("contract_id", contract.id)
        .eq("status", "pending_verification"),
      supabase
        .from("conversations")
        .select("id, messages(id, sender_id, body, has_blocked_contact_info, created_at)")
        .eq("contract_id", contract.id)
        .maybeSingle(),
      supabase
        .from("reviews")
        .select("id, reviewer_id, reviewee_id, rating, comment, is_published, published_at, created_at")
        .eq("contract_id", contract.id),
    ]);

  const txByMilestone = new Map<string, PendingFundingTx>();
  for (const tx of pendingTxs ?? []) {
    if (tx.milestone_id) txByMilestone.set(tx.milestone_id, tx);
  }

  const rawMsgs = (conv?.messages ?? []) as ThreadMessage[];
  const sortedMessages = [...rawMsgs].sort(
    (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
  );

  const myReview = (reviews ?? []).find((r) => r.reviewer_id === userData.user.id);
  const counterpartReview = (reviews ?? []).find(
    (r) => r.reviewer_id !== userData.user.id && r.is_published
  );

  const viewerRole = contract.freelancer_id === userData.user.id ? "freelancer" : "client";
  const isContractActive = contract.status === "active" || contract.status === "completed";

  return (
    <main className="mx-auto max-w-4xl space-y-6 px-4 py-10">
      <ContractRealtimeSync contractId={contract.id} />

      <div className="rounded-lg border p-6">
        <h1 className="text-2xl font-bold">Detalle de Contrato</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Estado: <strong className="text-foreground">{contract.status}</strong> · Total:{" "}
          <strong className="text-foreground">
            ${(contract.gross_amount_minor / 100).toFixed(2)} USD
          </strong>{" "}
          · Tu rol: {viewerRole === "freelancer" ? "Freelancer" : "Cliente"}
        </p>
      </div>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Hitos y Entregables</h2>
        {(milestones ?? []).map((m) => (
          <MilestoneActionsCard
            key={m.id}
            contractId={contract.id}
            milestone={{
              id: m.id,
              position: m.position,
              title: m.title,
              description: m.description,
              amountMinor: m.amount_minor,
              status: m.status,
              deliverableNotes: m.deliverable_notes,
              deliverablePaths: m.deliverable_paths ?? [],
            }}
            pendingTx={txByMilestone.get(m.id) ?? null}
            viewerRole={viewerRole}
          />
        ))}
      </section>

      {conv?.id && (
        <section>
          <ConversationThread
            conversationId={conv.id}
            currentUserId={userData.user.id}
            messages={sortedMessages}
            isContractActive={isContractActive}
          />
        </section>
      )}

      {contract.status === "completed" && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">Reseñas del Contrato</h2>

          {!myReview ? (
            <ReviewForm contractId={contract.id} />
          ) : (
            <div className="rounded-lg border p-4 text-sm">
              <div className="flex items-center justify-between">
                <span className="font-semibold">Tu reseña enviada</span>
                <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">
                  {myReview.rating} ★ · {myReview.is_published ? "Publicada" : "Pendiente de contraparte (doble ciego)"}
                </span>
              </div>
              <p className="mt-2 whitespace-pre-wrap text-muted-foreground">{myReview.comment}</p>
            </div>
          )}

          {counterpartReview && (
            <div className="rounded-lg border bg-muted/20 p-4 text-sm">
              <div className="flex items-center justify-between">
                <span className="font-semibold">Reseña recibida</span>
                <span className="rounded bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-900">
                  {counterpartReview.rating} ★
                </span>
              </div>
              <p className="mt-2 whitespace-pre-wrap text-muted-foreground">
                {counterpartReview.comment}
              </p>
            </div>
          )}
        </section>
      )}
    </main>
  );
}
