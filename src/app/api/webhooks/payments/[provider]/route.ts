import { NextResponse } from "next/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { MockPaymentAdapter } from "@/modules/payments/adapters/mock.adapter";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ provider: string }> }
) {
  const { provider } = await params;
  if (provider !== "mock") {
    return NextResponse.json({ error: "Proveedor no soportado" }, { status: 400 });
  }

  const rawBody = await req.text();
  const adapter = new MockPaymentAdapter();

  try {
    const event = await adapter.verifyAndParseWebhook(rawBody, req.headers);
    const admin = createAdminSupabaseClient();

    const { error: dupErr } = await admin.from("webhook_events").insert({
      provider,
      external_event_id: event.externalEventId,
      payload: event,
    });

    if (dupErr?.code === "23505") {
      return NextResponse.json({ ok: true, deduplicated: true });
    }

    if (event.status === "succeeded") {
      await admin.rpc("confirm_milestone_funding", {
        p_transaction_id: event.transactionId,
        p_provider_tx_ref: event.providerTxRef,
        p_actor_id: "00000000-0000-0000-0000-000000000000",
      });
    }

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Webhook inválido" }, { status: 400 });
  }
}
