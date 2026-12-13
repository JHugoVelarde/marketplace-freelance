import { createAdminSupabaseClient } from "@/lib/supabase/admin";

interface NotifyEventParams {
  recipientId: string;
  recipientEmail?: string;
  eventType: string;
  title: string;
  body: string;
  entityType: "project" | "proposal" | "contract" | "milestone" | "dispute" | "organization";
  entityId: string;
}

export async function notifyEvent(params: NotifyEventParams) {
  const admin = createAdminSupabaseClient();

  await admin.from("notifications").insert({
    recipient_id: params.recipientId,
    event_type: params.eventType,
    title: params.title,
    body: params.body,
    entity_type: params.entityType,
    entity_id: params.entityId,
  });

  if (params.recipientEmail && process.env.RESEND_API_KEY) {
    await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM ?? "no-reply@marketplace.bo",
        to: params.recipientEmail,
        subject: params.title,
        text: params.body,
      }),
    }).catch(() => undefined);
  }
}
