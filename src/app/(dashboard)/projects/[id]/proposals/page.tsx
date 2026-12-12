import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { AcceptProposalButton } from "@/components/proposals/AcceptProposalButton";
import {
  ConversationThread,
  type ThreadMessage,
} from "@/components/messaging/ConversationThread";

export const dynamic = "force-dynamic";

export default async function ProjectProposalsPage({
  params,
}: {
  params: { id: string };
}) {
  const supabase = await createServerSupabaseClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect("/login");

  const { data: project } = await supabase
    .from("projects")
    .select("id, title, status, modality, client_profile_id, organization_id")
    .eq("id", params.id)
    .single();

  if (!project) notFound();

  const { data: proposals } = await supabase
    .from("proposals")
    .select(
      "id, freelancer_id, cover_letter, proposed_total_minor, estimated_days, status, created_at, proposal_milestones(id, position, title, description, amount_minor, due_days), conversations(id, messages(id, sender_id, body, has_blocked_contact_info, created_at))"
    )
    .eq("project_id", project.id)
    .order("created_at", { ascending: false });

  const { data: existingContract } = await supabase
    .from("contracts")
    .select("id")
    .eq("project_id", project.id)
    .maybeSingle();

  return (
    <main className="mx-auto max-w-4xl space-y-6 px-4 py-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href={`/projects/${project.id}`} className="text-xs text-muted-foreground hover:underline">
            ← Volver al requerimiento
          </Link>
          <h1 className="mt-1 text-2xl font-bold">Propuestas: {project.title}</h1>
          <p className="text-xs text-muted-foreground">Estado del proyecto: {project.status}</p>
        </div>

        {existingContract && (
          <Link
            href={`/contracts/${existingContract.id}`}
            className="rounded-md bg-foreground px-4 py-2 text-xs font-medium text-background"
          >
            Ir al Contrato Activo
          </Link>
        )}
      </div>

      {!proposals || proposals.length === 0 ? (
        <div className="rounded-lg border p-8 text-center text-sm text-muted-foreground">
          Aún no has recibido propuestas para este requerimiento.
        </div>
      ) : (
        <div className="space-y-6">
          {proposals.map((prop) => {
            const conv = Array.isArray(prop.conversations)
              ? prop.conversations[0]
              : prop.conversations;
            const rawMessages = (conv?.messages ?? []) as ThreadMessage[];
            const sortedMessages = [...rawMessages].sort(
              (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
            );
            const milestones = [...(prop.proposal_milestones ?? [])].sort(
              (a, b) => a.position - b.position
            );

            return (
              <article key={prop.id} className="space-y-4 rounded-lg border p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <span className="rounded bg-muted px-2 py-0.5 text-xs font-medium">
                      Estado: {prop.status}
                    </span>
                    <p className="mt-2 text-sm font-semibold">
                      Total propuesto: ${(prop.proposed_total_minor / 100).toFixed(2)} USD · {prop.estimated_days} días
                    </p>
                  </div>

                  {["published", "in_negotiation"].includes(project.status) &&
                    ["submitted", "shortlisted"].includes(prop.status) && (
                      <AcceptProposalButton proposalId={prop.id} />
                    )}
                </div>

                <p className="whitespace-pre-wrap text-sm text-muted-foreground">
                  {prop.cover_letter}
                </p>

                {milestones.length > 0 && (
                  <div className="space-y-1.5 rounded bg-muted/30 p-3">
                    <p className="text-xs font-semibold">Hitos propuestos:</p>
                    {milestones.map((m) => (
                      <div key={m.id} className="flex justify-between text-xs">
                        <span>
                          {m.position}. {m.title} ({m.due_days}d)
                        </span>
                        <span className="font-medium">${(m.amount_minor / 100).toFixed(2)} USD</span>
                      </div>
                    ))}
                  </div>
                )}

                {conv?.id && (
                  <ConversationThread
                    conversationId={conv.id}
                    currentUserId={userData.user.id}
                    messages={sortedMessages}
                    isContractActive={false}
                  />
                )}
              </article>
            );
          })}
        </div>
      )}
    </main>
  );
}
