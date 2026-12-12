"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { DomainError, toActionError, type ActionResult } from "@/lib/errors";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { requireAuthenticatedUser } from "@/modules/auth-profiles/service";
import { requireAdminUser } from "@/modules/admin/service";
import { notifyEvent } from "@/modules/notifications/service";

const requestWithdrawalSchema = z
  .object({
    amountMinor: z.number().int().min(100, "El monto mínimo de retiro es $1.00 USD."),
    payoutMethod: z.enum(["bank_transfer_bo", "qr_bolivia", "bank_transfer_intl"]),
    accountHolder: z.string().trim().min(3, "Ingresa el nombre del titular.").max(120),
    bankName: z.string().trim().min(2, "Ingresa el banco o billetera.").max(120),
    accountNumber: z.string().trim().min(3, "Ingresa el número de cuenta o celular QR.").max(120),
    notes: z.string().trim().max(300).optional(),
  })
  .strict();

const processWithdrawalSchema = z
  .object({
    withdrawalId: z.string().uuid(),
    decision: z.enum(["paid", "rejected"]),
    payoutReference: z.string().trim().max(160).optional(),
    adminNotes: z.string().trim().max(500).optional(),
  })
  .strict();

export async function requestWithdrawalAction(
  rawInput: unknown
): Promise<ActionResult<{ withdrawalId: string }>> {
  try {
    const parsed = requestWithdrawalSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError(
        "VALIDATION_ERROR",
        "Revisa los datos de tu solicitud de retiro.",
        parsed.error.flatten().fieldErrors
      );
    }

    const supabase = await createServerSupabaseClient();
    const user = await requireAuthenticatedUser(supabase);
    const admin = createAdminSupabaseClient();

    const { data: withdrawalId, error } = await admin.rpc("request_freelancer_withdrawal", {
      p_freelancer_id: user.id,
      p_amount_minor: parsed.data.amountMinor,
      p_payout_method: parsed.data.payoutMethod,
      p_payout_details: {
        accountHolder: parsed.data.accountHolder,
        bankName: parsed.data.bankName,
        accountNumber: parsed.data.accountNumber,
        notes: parsed.data.notes ?? "",
      },
    });

    if (error || !withdrawalId) {
      const msg = error?.message ?? "No se pudo registrar la solicitud de retiro.";
      if (msg.includes("CONFLICT_STATE:")) {
        throw new DomainError("CONFLICT_STATE", msg.split("CONFLICT_STATE:")[1]);
      }
      if (msg.includes("VALIDATION_ERROR:")) {
        throw new DomainError("VALIDATION_ERROR", msg.split("VALIDATION_ERROR:")[1]);
      }
      throw new DomainError("INTERNAL_ERROR", msg);
    }

    revalidatePath("/wallet");
    revalidatePath("/admin");
    return { ok: true, data: { withdrawalId: withdrawalId as string } };
  } catch (err) {
    return toActionError(err);
  }
}

export async function processWithdrawalAction(
  rawInput: unknown
): Promise<ActionResult<{ withdrawalId: string; status: string }>> {
  try {
    const parsed = processWithdrawalSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError("VALIDATION_ERROR", "Datos de procesamiento inválidos.");
    }

    if (
      parsed.data.decision === "paid" &&
      (!parsed.data.payoutReference || parsed.data.payoutReference.length < 3)
    ) {
      throw new DomainError(
        "VALIDATION_ERROR",
        "Ingresa la referencia bancaria o comprobante del pago realizado."
      );
    }

    const supabase = await createServerSupabaseClient();
    const adminUser = await requireAdminUser(supabase);
    const admin = createAdminSupabaseClient();

    const { data: reqRow, error: fetchErr } = await admin
      .from("withdrawal_requests")
      .select("id, freelancer_id, amount_minor, status")
      .eq("id", parsed.data.withdrawalId)
      .single();

    if (fetchErr || !reqRow) {
      throw new DomainError("NOT_FOUND", "Solicitud de retiro no encontrada.");
    }

    if (reqRow.status !== "pending" && reqRow.status !== "processing") {
      throw new DomainError("CONFLICT_STATE", "Esta solicitud de retiro ya fue procesada.");
    }

    const nowIso = new Date().toISOString();
    const { error: updErr } = await admin
      .from("withdrawal_requests")
      .update({
        status: parsed.data.decision,
        payout_reference: parsed.data.payoutReference ?? null,
        admin_notes: parsed.data.adminNotes ?? null,
        processed_by_admin_id: adminUser.id,
        processed_at: nowIso,
      })
      .eq("id", reqRow.id);

    if (updErr) {
      throw new DomainError("INTERNAL_ERROR", "No se pudo actualizar la solicitud de retiro.");
    }

    await admin.from("audit_logs").insert({
      actor_id: adminUser.id,
      entity_type: "withdrawal_request",
      entity_id: reqRow.id,
      action: parsed.data.decision === "paid" ? "withdrawal_paid" : "withdrawal_rejected",
      from_state: reqRow.status,
      to_state: parsed.data.decision,
      payload: {
        amount_minor: reqRow.amount_minor,
        payout_reference: parsed.data.payoutReference ?? null,
        admin_notes: parsed.data.adminNotes ?? null,
      },
    });

    const usdFormatted = (Number(reqRow.amount_minor) / 100).toFixed(2);
    await notifyEvent({
      recipientId: reqRow.freelancer_id,
      eventType: parsed.data.decision === "paid" ? "withdrawal_paid" : "withdrawal_rejected",
      title:
        parsed.data.decision === "paid"
          ? "Retiro pagado"
          : "Solicitud de retiro rechazada",
      body:
        parsed.data.decision === "paid"
          ? `Tu retiro de $${usdFormatted} USD fue transferido (Ref: ${parsed.data.payoutReference}).`
          : `Tu solicitud de retiro de $${usdFormatted} USD fue rechazada. ${parsed.data.adminNotes ?? "El saldo volvió a tu billetera disponible."}`,
      entityType: "milestone",
      entityId: reqRow.id,
    }).catch(() => undefined);

    revalidatePath("/admin");
    revalidatePath("/wallet");
    return {
      ok: true,
      data: {
        withdrawalId: reqRow.id,
        status: parsed.data.decision,
      },
    };
  } catch (err) {
    return toActionError(err);
  }
}
