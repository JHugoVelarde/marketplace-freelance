import type { SupabaseClient } from "@supabase/supabase-js";
import { DomainError } from "@/lib/errors";
import type {
  createOrganizationSchema,
  switchActiveRoleSchema,
  upsertFreelancerProfileSchema,
} from "./schemas";
import type { z } from "zod";

export async function requireAuthenticatedUser(supabase: SupabaseClient) {
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) {
    throw new DomainError("UNAUTHENTICATED", "Debes iniciar sesión para continuar.");
  }
  return data.user;
}

export async function switchActiveRole(
  supabase: SupabaseClient,
  input: z.infer<typeof switchActiveRoleSchema>
) {
  const user = await requireAuthenticatedUser(supabase);

  const { data: profile, error: fetchErr } = await supabase
    .from("profiles")
    .select("id, can_act_as_client, can_act_as_freelancer, active_role")
    .eq("id", user.id)
    .single();

  if (fetchErr || !profile) {
    throw new DomainError("NOT_FOUND", "Perfil de usuario no encontrado.");
  }

  if (input.targetRole === "freelancer" && !profile.can_act_as_freelancer) {
    throw new DomainError(
      "FORBIDDEN",
      "Primero completa tu perfil profesional de freelancer para activar este modo."
    );
  }

  if (input.targetRole === "client" && !profile.can_act_as_client) {
    throw new DomainError("FORBIDDEN", "Tu cuenta no tiene habilitado el modo cliente.");
  }

  if (profile.active_role === input.targetRole) {
    return { activeRole: profile.active_role };
  }

  const { error: updateErr } = await supabase
    .from("profiles")
    .update({ active_role: input.targetRole })
    .eq("id", user.id);

  if (updateErr) {
    throw new DomainError("INTERNAL_ERROR", "No se pudo cambiar el rol activo.");
  }

  return { activeRole: input.targetRole };
}

export async function upsertFreelancerProfile(
  supabase: SupabaseClient,
  input: z.infer<typeof upsertFreelancerProfileSchema>
) {
  const user = await requireAuthenticatedUser(supabase);

  const { error: fpErr } = await supabase.from("freelancer_profiles").upsert(
    {
      profile_id: user.id,
      headline: input.headline,
      bio: input.bio,
      hourly_ref_minor: input.hourlyRefMinor ?? null,
      currency_code: "USD",
      availability_status: input.availabilityStatus,
      portfolio_urls: input.portfolioUrls,
    },
    { onConflict: "profile_id" }
  );

  if (fpErr) {
    throw new DomainError("INTERNAL_ERROR", "No se pudo guardar el perfil profesional.");
  }

  const { error: profErr } = await supabase
    .from("profiles")
    .update({ can_act_as_freelancer: true })
    .eq("id", user.id);

  if (profErr) {
    throw new DomainError("INTERNAL_ERROR", "No se pudo habilitar el modo freelancer.");
  }

  return { profileId: user.id, canActAsFreelancer: true };
}

export async function createOrganization(
  supabase: SupabaseClient,
  input: z.infer<typeof createOrganizationSchema>
) {
  await requireAuthenticatedUser(supabase);

  const { data: orgId, error } = await supabase.rpc("create_organization_with_owner", {
    p_legal_name: input.legalName,
    p_trade_name: input.tradeName ?? "",
    p_tax_id: input.taxId,
    p_tax_id_type: input.taxIdType,
    p_country_code: input.countryCode,
    p_billing_email: input.billingEmail,
  });

  if (error || !orgId) {
    throw new DomainError("INTERNAL_ERROR", "No se pudo registrar la cuenta de empresa.");
  }

  return { organizationId: orgId as string };
}
