import Link from "next/link";
import { notFound } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { SubmitProposalForm } from "@/components/proposals/SubmitProposalForm";
import {
  ConversationThread,
  type ThreadMessage,
} from "@/components/messaging/ConversationThread";

export const dynamic = "force-dynamic";

export default async function ProjectDetailPage({
  params,
}: {
  params: { id: string };
}) {
  const supabase = await createServerSupabaseClient();
  const { data: userData } = await supabase.auth.getUser();

  const { data: project } = await supabase
    .from("projects")
    .select("id, title, description, modality, budget_min_minor, budget_max_minor, client_profile_id, organization_id, status")
    .eq("id", params.id)
    .single();

  if (!project) notFound();

  let isOwner = userData.user?.id === project.client_profile_id;
  if (!isOwner && userData.user && project.organization_id) {
    const { data: member } = await supabase
      .from("organization_members")
      .select("role")
      .eq("organization_id", project.organization_id)
      .eq("profile_id", userData.user.id)
      .in("role", ["owner", "hiring_manager"])
      .maybeSingle();
    isOwner = Boolean(member);
  }

  let proposalCount = 0;
  if (isOwner) {
    const { count } = await supabase
      .from("proposals")
      .select("id", { count: "exact", head: true })
      .eq("project_id", project.id);
    proposalCount = count ?? 0;
  }

  let myProposal: {
    id: string;
    status: string;
    proposed_total_minor: number;
    conversationId: string | null;
    messages: ThreadMessage[];
  } | null = null;

  if (userData.user && !isOwner) {
    const { data: prop } = await supabase
      .from("proposals")
      .select("id, status, proposed_total_minor, conversations(id, messages(id, sender_id, body, has_blocked_contact_info, created_at))")
      .eq("project_id", project.id)
      .eq("freelancer_id", userData.user.id)
      .maybeSingle();

    if (prop) {
      const conv = Array.isArray(prop.conversations)
        ? prop.conversations[0]
        : prop.conversations;
      const rawMsgs = (conv?.messages ?? []) as ThreadMessage[];
      myProposal = {
        id: prop.id,
        status: prop.status,
        proposed_total_minor: prop.proposed_total_minor,
        conversationId: conv?.id ?? null,
        messages: [...rawMsgs].sort(
          (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
        ),
      };
    }
  }

  return (
    <main className="mx-auto max-w-3xl space-y-6 px-4 py-10">
      <div className="space-y-3 rounded-lg border p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">{project.title}</h1>
            <p className="mt-1 text-xs text-muted-foreground">
              Modalidad: {project.modality === "fixed_price" ? "Precio Fijo (1 hito)" : "Por Hitos"} · Presupuesto: ${(project.budget_min_minor / 100).toFixed(0)} – ${(project.budget_max_minor / 100).toFixed(0)} USD · Estado: {project.status}
            </p>
          </div>

          {isOwner && (
            <Link
              href={`/projects/${project.id}/proposals`}
              className="inline-flex items-center gap-2 rounded-md bg-foreground px-4 py-2 text-xs font-medium text-background"
            >
              Ver Propuestas Recibidas
              <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-emerald-500 px-1.5 text-[11px] font-bold text-white">
                {proposalCount}
              </span>
            </Link>
          )}
        </div>

        <p className="whitespace-pre-wrap pt-2 text-sm">{project.description}</p>
      </div>

      {userData.user && !isOwner && myProposal && (
        <section className="space-y-4 rounded-lg border p-6">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold">Tu Propuesta Enviada</h2>
            <span className="rounded bg-muted px-2 py-0.5 text-xs font-medium">
              {myProposal.status} · ${(myProposal.proposed_total_minor / 100).toFixed(2)} USD
            </span>
          </div>
          {myProposal.conversationId && (
            <ConversationThread
              conversationId={myProposal.conversationId}
              currentUserId={userData.user.id}
              messages={myProposal.messages}
              isContractActive={false}
            />
          )}
        </section>
      )}

      {userData.user && !isOwner && !myProposal && project.status === "published" && (
        <section className="rounded-lg border p-6">
          <h2 className="mb-4 text-lg font-semibold">Enviar Propuesta</h2>
          <SubmitProposalForm projectId={project.id} modality={project.modality} />
        </section>
      )}
    </main>
  );
}
