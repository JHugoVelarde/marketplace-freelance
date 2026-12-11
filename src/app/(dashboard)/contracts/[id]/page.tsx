import { notFound, redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { MilestoneActionsCard } from "@/components/contracts/MilestoneActionsCard";
import { ReviewForm } from "@/components/reviews/ReviewForm";

export default async function ContractDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createServerSupabaseClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect("/login");

  const { data: contract } = await supabase
    .from("contracts")
    .select("id, status, gross_amount_minor, freelancer_id, client_profile_id")
    .eq("id", id)
    .single();

  if (!contract) notFound();

  const { data: milestones } = await supabase
    .from("milestones")
    .select("id, position, title, amount_minor, status")
    .eq("contract_id", contract.id)
    .order("position", { ascending: true });

  const viewerRole = contract.freelancer_id === userData.user.id ? "freelancer" : "client";

  return (
    <main className="mx-auto max-w-3xl space-y-6 px-4 py-10">
      <div className="rounded-lg border p-6">
        <h1 className="text-2xl font-bold">Contrato</h1>
        <p className="text-sm text-muted-foreground">
          Estado: <strong>{contract.status}</strong> · Total: ${(contract.gross_amount_minor / 100).toFixed(2)} USD
        </p>
      </div>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Hitos</h2>
        {(milestones ?? []).map((m) => (
          <MilestoneActionsCard
            key={m.id}
            milestone={{
              id: m.id,
              position: m.position,
              title: m.title,
              amountMinor: m.amount_minor,
              status: m.status,
            }}
            viewerRole={viewerRole}
          />
        ))}
      </section>

      {contract.status === "completed" && (
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">Calificar Experiencia</h2>
          <ReviewForm contractId={contract.id} />
        </section>
      )}
    </main>
  );
}
