"use server";

import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { DomainError, toActionError, type ActionResult } from "@/lib/errors";
import { sendMessageSchema } from "./schemas";
import * as service from "./service";

export async function sendMessageAction(
  rawInput: unknown
): Promise<ActionResult<{ messageId: string; hasBlockedContactInfo: boolean }>> {
  try {
    const parsed = sendMessageSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError(
        "VALIDATION_ERROR",
        "Mensaje inválido.",
        parsed.error.flatten().fieldErrors
      );
    }

    const supabase = await createServerSupabaseClient();
    const data = await service.sendMessage(supabase, parsed.data);
    revalidatePath("/projects");
    revalidatePath("/contracts");
    return { ok: true, data };
  } catch (err) {
    return toActionError(err);
  }
}
