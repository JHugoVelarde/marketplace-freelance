import type { SupabaseClient } from "@supabase/supabase-js";
import type { z } from "zod";
import { DomainError } from "@/lib/errors";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { requireAuthenticatedUser } from "@/modules/auth-profiles/service";
import { sanitizePreContractMessage } from "./anti-evasion";
import type { sendMessageSchema } from "./schemas";

export async function sendMessage(
  supabase: SupabaseClient,
  input: z.infer<typeof sendMessageSchema>
) {
  const user = await requireAuthenticatedUser(supabase);

  const { data: conversation, error: convErr } = await supabase
    .from("conversations")
    .select("id, proposal_id, contract_id")
    .eq("id", input.conversationId)
    .single();

  if (convErr || !conversation) {
    throw new DomainError("FORBIDDEN", "No tienes acceso a esta conversación.");
  }

  let isContractActive = false;
  if (conversation.contract_id) {
    const { data: contract } = await supabase
      .from("contracts")
      .select("status")
      .eq("id", conversation.contract_id)
      .single();

    isContractActive = contract?.status === "active" || contract?.status === "completed";
  }

  const { sanitizedBody, hasBlockedContactInfo } = sanitizePreContractMessage(
    input.body,
    isContractActive
  );

  const admin = createAdminSupabaseClient();
  const { data: message, error: insErr } = await admin
    .from("messages")
    .insert({
      conversation_id: conversation.id,
      sender_id: user.id,
      body: sanitizedBody,
      has_blocked_contact_info: hasBlockedContactInfo,
      attachment_paths: input.attachmentPaths,
    })
    .select("id, sender_id, body, has_blocked_contact_info, created_at")
    .single();

  if (insErr || !message) {
    throw new DomainError("INTERNAL_ERROR", "No se pudo enviar el mensaje.");
  }

  return {
    messageId: message.id as string,
    hasBlockedContactInfo,
    message: {
      id: message.id as string,
      sender_id: message.sender_id as string,
      body: message.body as string,
      has_blocked_contact_info: Boolean(message.has_blocked_contact_info),
      created_at: message.created_at as string,
    },
  };
}
