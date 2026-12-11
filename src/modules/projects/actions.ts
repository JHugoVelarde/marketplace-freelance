"use server";

import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { DomainError, toActionError, type ActionResult } from "@/lib/errors";
import { createProjectSchema, transitionProjectStatusSchema } from "./schemas";
import * as service from "./service";

export async function createProjectAction(
  rawInput: unknown
): Promise<ActionResult<{ projectId: string; status: string }>> {
  try {
    const parsed = createProjectSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError(
        "VALIDATION_ERROR",
        "Revisa los campos del requerimiento.",
        parsed.error.flatten().fieldErrors
      );
    }
    const supabase = await createServerSupabaseClient();
    const data = await service.createProject(supabase, parsed.data);
    revalidatePath("/projects");
    return { ok: true, data };
  } catch (err) {
    return toActionError(err);
  }
}

export async function transitionProjectStatusAction(
  rawInput: unknown
): Promise<ActionResult<{ projectId: string; status: string }>> {
  try {
    const parsed = transitionProjectStatusSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError("VALIDATION_ERROR", "Estado inválido.");
    }
    const supabase = await createServerSupabaseClient();
    const data = await service.transitionProjectStatus(supabase, parsed.data);
    revalidatePath("/projects");
    return { ok: true, data };
  } catch (err) {
    return toActionError(err);
  }
}
