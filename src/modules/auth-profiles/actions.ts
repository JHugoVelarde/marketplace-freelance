"use server";

import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { DomainError, toActionError, type ActionResult } from "@/lib/errors";
import {
  createOrganizationSchema,
  switchActiveRoleSchema,
  upsertFreelancerProfileSchema,
} from "./schemas";
import * as service from "./service";

export async function switchActiveRoleAction(
  rawInput: unknown
): Promise<ActionResult<{ activeRole: string }>> {
  try {
    const parsed = switchActiveRoleSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError("VALIDATION_ERROR", "Datos inválidos.", parsed.error.flatten().fieldErrors);
    }
    const supabase = await createServerSupabaseClient();
    const data = await service.switchActiveRole(supabase, parsed.data);
    revalidatePath("/");
    return { ok: true, data };
  } catch (err) {
    return toActionError(err);
  }
}

export async function upsertFreelancerProfileAction(
  rawInput: unknown
): Promise<ActionResult<{ profileId: string; canActAsFreelancer: boolean }>> {
  try {
    const parsed = upsertFreelancerProfileSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError("VALIDATION_ERROR", "Revisa los campos del perfil.", parsed.error.flatten().fieldErrors);
    }
    const supabase = await createServerSupabaseClient();
    const data = await service.upsertFreelancerProfile(supabase, parsed.data);
    revalidatePath("/settings/context");
    return { ok: true, data };
  } catch (err) {
    return toActionError(err);
  }
}

export async function createOrganizationAction(
  rawInput: unknown
): Promise<ActionResult<{ organizationId: string }>> {
  try {
    const parsed = createOrganizationSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError("VALIDATION_ERROR", "Revisa los datos fiscales.", parsed.error.flatten().fieldErrors);
    }
    const supabase = await createServerSupabaseClient();
    const data = await service.createOrganization(supabase, parsed.data);
    revalidatePath("/settings/context");
    return { ok: true, data };
  } catch (err) {
    return toActionError(err);
  }
}
