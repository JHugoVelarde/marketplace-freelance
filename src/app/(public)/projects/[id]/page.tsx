import { notFound } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { SubmitProposalForm } from "@/components/proposals/SubmitProposalForm";

export default async function ProjectDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createServerSupabaseClient();
  const { data: userData } = await supabase.auth.getUser();

  const { data: project } = await supabase
    .from("projects")
    .select("id, title, description, modality, budget_min_minor, budget_max_minor, client_profile_id, status")
    .eq("id", id)
    .single();

  if (!project) notFound();

  const isOwner = userData.user?.id === project.client_profile_id;

  return (
    <main className="mx-auto max-w-3xl space-y-6 px-4 py-10">
      <div className="space-y-2 rounded-lg border p-6">
        <h1 className="text-2xl font-bold">{project.title}</h1>
        <p className="text-xs text-muted-foreground">
          Modalidad: {project.modality} · Presupuesto: ${(project.budget_min_minor / 100).toFixed(0)} - ${(project.budget_max_minor / 100).toFixed(0)} USD
        </p>
        <p className="pt-2 text-sm whitespace-pre-wrap">{project.description}</p>
      </div>

      {userData.user && !isOwner && project.status === "published" && (
        <section className="rounded-lg border p-6">
          <h2 className="mb-4 text-lg font-semibold">Enviar Propuesta</h2>
          <SubmitProposalForm projectId={project.id} modality={project.modality} />
        </section>
      )}
    </main>
  );
}
