import type { SupabaseClient } from "@supabase/supabase-js";
import type { z } from "zod";
import { DomainError } from "@/lib/errors";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { requireAuthenticatedUser } from "@/modules/auth-profiles/service";
import { notifyEvent } from "@/modules/notifications/service";
import type { acceptProposalSchema, submitProposalSchema } from "./schemas";

export async function submitProposal(
  supabase: SupabaseClient,
  input: z.infer<typeof submitProposalSchema>
) {
  const user = await requireAuthenticatedUser(supabase);

  const { data: project, error: projErr } = await supabase
    .from("projects")
    .select("id, title, status, modality, client_profile_id, organization_id, created_by_profile_id")
    .eq("id", input.projectId)
    .single();

  if (projErr || !project) {
    throw new DomainError("NOT_FOUND", "Proyecto no encontrado.");
  }
  if (!["published", "in_negotiation"].includes(project.status)) {
    throw new DomainError("CONFLICT_STATE", "Este proyecto ya no recibe propuestas.");
  }
  if (project.modality === "fixed_price" && input.milestones.length !== 1) {
    throw new DomainError(
      "VALIDATION_ERROR",
      "Los proyectos de precio fijo deben enviarse con exactamente 1 hito por el 100%."
    );
  }
  if (project.client_profile_id === user.id) {
    throw new DomainError("FORBIDDEN", "No puedes enviar una propuesta a tu propio proyecto.");
  }

  const totalMinor = input.milestones.reduce((acc, m) => acc + m.amountMinor, 0);

  const { data: proposal, error: insertErr } = await supabase
    .from("proposals")
    .insert({
      project_id: input.projectId,
      freelancer_id: user.id,
      cover_letter: input.coverLetter,
      proposed_total_minor: totalMinor,
      currency_code: "USD",
      estimated_days: input.estimatedDays,
      status: "submitted",
    })
    .select("id")
    .single();

  if (insertErr || !proposal) {
    throw new DomainError("CONFLICT_STATE", "Ya enviaste una propuesta a este proyecto o no tienes perfil freelancer.");
  }

  const milestoneRows = input.milestones.map((m, idx) => ({
    proposal_id: proposal.id,
    position: idx + 1,
    title: m.title,
    description: m.description,
    amount_minor: m.amountMinor,
    due_days: m.dueDays,
  }));

  const { error: msErr } = await supabase.from("proposal_milestones").insert(milestoneRows);
  if (msErr) {
    throw new DomainError("INTERNAL_ERROR", "Error al guardar los hitos de la propuesta.");
  }

  await supabase.from("conversations").insert({ proposal_id: proposal.id });

  // Notificación in-app en tiempo real al cliente dueño del proyecto
  await notifyEvent({
    recipientId: project.created_by_profile_id,
    eventType: "new_proposal",
    title: "Nueva propuesta recibida",
    body: `Recibiste una nueva propuesta en "${project.title}" por $${(totalMinor / 100).toFixed(2)} USD.`,
    entityType: "project",
    entityId: project.id,
  }).catch(() => undefined);

  return { proposalId: proposal.id as string, proposedTotalMinor: totalMinor };
}

export async function acceptProposal(
  supabase: SupabaseClient,
  input: z.infer<typeof acceptProposalSchema>
) {
  const user = await requireAuthenticatedUser(supabase);
  const adminClient = createAdminSupabaseClient();

  const { data: contractId, error } = await adminClient.rpc(
    "accept_proposal_create_contract",
    {
      p_proposal_id: input.proposalId,
      p_actor_id: user.id,
      p_client_fee_bps: 0,
      p_freelancer_fee_bps: 0,
    }
  );

  if (error || !contractId) {
    throw new DomainError("CONFLICT_STATE", error?.message ?? "No se pudo aceptar la propuesta.");
  }

  return { contractId: contractId as string };
}
