"use server";

import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { DomainError, toActionError, type ActionResult } from "@/lib/errors";
import { sendMessageSchema } from "./schemas";
import * as service from "./service";

export interface SavedMessageDTO {
  id: string;
  sender_id: string;
  body: string;
  has_blocked_contact_info: boolean;
  created_at: string;
}

export async function sendMessageAction(
  rawInput: unknown
): Promise<
  ActionResult<{
    messageId: string;
    hasBlockedContactInfo: boolean;
    message: SavedMessageDTO;
  }>
> {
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
