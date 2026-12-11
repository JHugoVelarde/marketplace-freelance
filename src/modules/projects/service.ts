import type { SupabaseClient } from "@supabase/supabase-js";
import type { z } from "zod";
import { DomainError } from "@/lib/errors";
import { assertProjectTransition, type ProjectStatus } from "@/lib/state-machine";
import { requireAuthenticatedUser } from "@/modules/auth-profiles/service";
import type {
  createProjectSchema,
  searchProjectsSchema,
  transitionProjectStatusSchema,
} from "./schemas";

export async function createProject(
  supabase: SupabaseClient,
  input: z.infer<typeof createProjectSchema>
) {
  const user = await requireAuthenticatedUser(supabase);

  if (input.organizationId) {
    const { data: membership } = await supabase
      .from("organization_members")
      .select("role")
      .eq("organization_id", input.organizationId)
      .eq("profile_id", user.id)
      .in("role", ["owner", "hiring_manager"])
      .maybeSingle();

    if (!membership) {
      throw new DomainError(
        "FORBIDDEN",
        "No tienes permisos en esta empresa para publicar requerimientos."
      );
    }
  }

  const initialStatus: ProjectStatus = input.publishNow ? "published" : "draft";

  const { data: project, error: insertErr } = await supabase
    .from("projects")
    .insert({
      client_profile_id: input.organizationId ? null : user.id,
      organization_id: input.organizationId ?? null,
      created_by_profile_id: user.id,
      category_id: input.categoryId,
      title: input.title,
      description: input.description,
      modality: input.modality,
      budget_min_minor: input.budgetMinMinor,
      budget_max_minor: input.budgetMaxMinor,
      currency_code: "USD",
      status: initialStatus,
      published_at: input.publishNow ? new Date().toISOString() : null,
    })
    .select("id, status")
    .single();

  if (insertErr || !project) {
    throw new DomainError("INTERNAL_ERROR", "No se pudo crear el requerimiento.");
  }

  const skillRows = input.skillIds.map((skillId) => ({
    project_id: project.id,
    skill_id: skillId,
  }));

  const { error: skillsErr } = await supabase.from("project_skills").insert(skillRows);
  if (skillsErr) {
    throw new DomainError("INTERNAL_ERROR", "Proyecto creado, pero falló la asignación de habilidades.");
  }

  return { projectId: project.id as string, status: project.status as ProjectStatus };
}

export async function transitionProjectStatus(
  supabase: SupabaseClient,
  input: z.infer<typeof transitionProjectStatusSchema>
) {
  await requireAuthenticatedUser(supabase);

  const { data: project, error } = await supabase
    .from("projects")
    .select("id, status")
    .eq("id", input.projectId)
    .single();

  if (error || !project) {
    throw new DomainError("NOT_FOUND", "Requerimiento no encontrado.");
  }

  assertProjectTransition(project.status as ProjectStatus, input.targetStatus);

  const { error: updateErr } = await supabase
    .from("projects")
    .update({
      status: input.targetStatus,
      published_at: input.targetStatus === "published" ? new Date().toISOString() : undefined,
      updated_at: new Date().toISOString(),
    })
    .eq("id", input.projectId);

  if (updateErr) {
    throw new DomainError("FORBIDDEN", "No tienes permisos para actualizar este proyecto.");
  }

  return { projectId: input.projectId, status: input.targetStatus };
}

export async function searchPublishedProjects(
  supabase: SupabaseClient,
  input: z.infer<typeof searchProjectsSchema>
) {
  const { data, error } = await supabase.rpc("search_published_projects", {
    p_query: input.query ?? null,
    p_category_id: input.categoryId ?? null,
    p_modality: input.modality ?? null,
    p_min_budget_minor: input.minBudgetMinor ?? null,
    p_skill_ids: input.skillIds ?? null,
    p_cursor: input.cursor ?? null,
    p_limit: input.limit,
  });

  if (error) {
    throw new DomainError("INTERNAL_ERROR", "Error al buscar requerimientos.");
  }

  const items = data ?? [];
  const nextCursor =
    items.length === input.limit ? items[items.length - 1].published_at : null;

  return { items, nextCursor };
}
