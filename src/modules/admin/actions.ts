"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { DomainError, toActionError, type ActionResult } from "@/lib/errors";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { notifyEvent } from "@/modules/notifications/service";
import {
  requireAdminUser,
  resolveDisputeSchema,
  validateDisputeSplitAmounts,
  verifyBoliviaFundingTx,
} from "./service";

const verifyPaymentSchema = z
  .object({
    transactionId: z.string().uuid(),
    approve: z.boolean(),
    rejectionReason: z.string().trim().max(500).optional(),
  })
  .strict();

const proofSignedUrlSchema = z
  .object({
    storagePath: z.string().min(3).max(500),
    download: z.boolean().optional(),
  })
  .strict();

export async function getAdminProofSignedUrlAction(
  rawInput: unknown
): Promise<ActionResult<{ signedUrl: string }>> {
  try {
    const parsed = proofSignedUrlSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError("VALIDATION_ERROR", "Ruta de comprobante inválida.");
    }

    const supabase = await createServerSupabaseClient();
    await requireAdminUser(supabase);

    const admin = createAdminSupabaseClient();
    const { data, error } = await admin.storage
      .from("payment-proofs")
      .createSignedUrl(
        parsed.data.storagePath,
        900,
        parsed.data.download ? { download: true } : undefined
      );

    if (error || !data?.signedUrl) {
      throw new DomainError("INTERNAL_ERROR", "No se pudo generar el enlace del comprobante.");
    }

    return { ok: true, data: { signedUrl: data.signedUrl } };
  } catch (err) {
    return toActionError(err);
  }
}

export async function verifyBoliviaPaymentAction(
  rawInput: unknown
): Promise<ActionResult<{ transactionId: string; status: string }>> {
  try {
    const parsed = verifyPaymentSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError("VALIDATION_ERROR", "Datos de verificación inválidos.");
    }

    const supabase = await createServerSupabaseClient();
    const adminUser = await requireAdminUser(supabase);
    const admin = createAdminSupabaseClient();

    const { data: tx, error: txErr } = await admin
      .from("payment_transactions")
      .select("id, contract_id, milestone_id, actor_profile_id, amount_minor, status, provider_tx_ref")
      .eq("id", parsed.data.transactionId)
      .single();

    if (txErr || !tx) {
      throw new DomainError("NOT_FOUND", "Transacción no encontrada.");
    }

    const { data: contract } = await admin
      .from("contracts")
      .select("id, freelancer_id, client_profile_id")
      .eq("id", tx.contract_id)
      .single();

    const { data: milestone } = tx.milestone_id
      ? await admin
          .from("milestones")
          .select("id, title")
          .eq("id", tx.milestone_id)
          .single()
      : { data: null };

    const result = await verifyBoliviaFundingTx(
      supabase,
      parsed.data.transactionId,
      parsed.data.approve
    );

    const milestoneTitle = milestone?.title ?? "el hito";

    if (parsed.data.approve) {
      if (contract?.freelancer_id) {
        await notifyEvent({
          recipientId: contract.freelancer_id,
          eventType: "milestone_funded",
          title: "Hito fondeado (QR verificado)",
          body: `El pago de "${milestoneTitle}" fue verificado por administración. Ya puedes iniciar y subir entregables.`,
          entityType: "contract",
          entityId: tx.contract_id,
        }).catch(() => undefined);
      }

      await notifyEvent({
        recipientId: tx.actor_profile_id,
        eventType: "payment_verified",
        title: "Comprobante QR aprobado",
        body: `Tu pago para "${milestoneTitle}" (ref. ${tx.provider_tx_ref ?? tx.id.slice(0, 8)}) fue verificado y acreditado al contrato.`,
        entityType: "contract",
        entityId: tx.contract_id,
      }).catch(() => undefined);
    } else {
      const reason =
        parsed.data.rejectionReason && parsed.data.rejectionReason.length > 0
          ? parsed.data.rejectionReason
          : "El comprobante no pudo ser conciliado en cuenta bancaria.";

      await admin.from("audit_logs").insert({
        actor_id: adminUser.id,
        entity_type: "payment_transaction",
        entity_id: tx.id,
        action: "payment_rejected",
        from_state: "pending_verification",
        to_state: "failed",
        payload: { reason, provider_tx_ref: tx.provider_tx_ref },
      });

      await notifyEvent({
        recipientId: tx.actor_profile_id,
        eventType: "payment_rejected",
        title: "Comprobante QR rechazado",
        body: `Tu comprobante para "${milestoneTitle}" fue rechazado: ${reason}`,
        entityType: "contract",
        entityId: tx.contract_id,
      }).catch(() => undefined);
    }

    revalidatePath("/admin");
    revalidatePath(`/contracts/${tx.contract_id}`);
    return {
      ok: true,
      data: {
        transactionId: tx.id,
        status: result.status,
      },
    };
  } catch (err) {
    return toActionError(err);
  }
}

export async function resolveDisputeAction(
  rawInput: unknown
): Promise<ActionResult<{ disputeId: string; resolution: string }>> {
  try {
    const parsed = resolveDisputeSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError(
        "VALIDATION_ERROR",
        "Revisa los montos y el resumen de resolución (mínimo 15 caracteres).",
        parsed.error.flatten().fieldErrors
      );
    }

    const supabase = await createServerSupabaseClient();
    const adminUser = await requireAdminUser(supabase);
    const admin = createAdminSupabaseClient();

    const { data: dispute, error: dispErr } = await admin
      .from("disputes")
      .select("id, contract_id, milestone_id, status")
      .eq("id", parsed.data.disputeId)
      .single();

    if (dispErr || !dispute) {
      throw new DomainError("NOT_FOUND", "Disputa no encontrada.");
    }

    if (dispute.status !== "open" && dispute.status !== "under_review") {
      throw new DomainError("CONFLICT_STATE", "Esta disputa ya fue resuelta anteriormente.");
    }

    const { data: milestone, error: msErr } = await admin
      .from("milestones")
      .select("id, contract_id, title, amount_minor, currency_code, status")
      .eq("id", dispute.milestone_id)
      .single();

    if (msErr || !milestone) {
      throw new DomainError("NOT_FOUND", "Hito asociado a la disputa no encontrado.");
    }

    const { data: contract, error: cErr } = await admin
      .from("contracts")
      .select("id, project_id, freelancer_id, client_profile_id, organization_id")
      .eq("id", dispute.contract_id)
      .single();

    if (cErr || !contract) {
      throw new DomainError("NOT_FOUND", "Contrato asociado no encontrado.");
    }

    const { resolution, freelancerAwardMinor, clientRefundMinor, summary } = parsed.data;
    validateDisputeSplitAmounts(milestone.amount_minor, freelancerAwardMinor, clientRefundMinor);

    if (resolution === "resolved_release" && (freelancerAwardMinor !== milestone.amount_minor || clientRefundMinor !== 0)) {
      throw new DomainError("VALIDATION_ERROR", "La liberación total debe asignar 100% al freelancer.");
    }
    if (resolution === "resolved_refund" && (clientRefundMinor !== milestone.amount_minor || freelancerAwardMinor !== 0)) {
      throw new DomainError("VALIDATION_ERROR", "El reembolso total debe asignar 100% al cliente.");
    }
    if (resolution === "resolved_split" && (freelancerAwardMinor <= 0 || clientRefundMinor <= 0)) {
      throw new DomainError("VALIDATION_ERROR", "En una división (split), ambas partes deben recibir un monto mayor a 0.");
    }

    const nowIso = new Date().toISOString();

    if (freelancerAwardMinor > 0) {
      const payoutKey = `dispute_payout_${dispute.id}`;
      const { data: payoutTx, error: pErr } = await admin
        .from("payment_transactions")
        .insert({
          contract_id: contract.id,
          milestone_id: milestone.id,
          actor_profile_id: adminUser.id,
          provider: "internal_ledger",
          idempotency_key: payoutKey,
          direction: "outbound_payout",
          amount_minor: freelancerAwardMinor,
          currency_code: milestone.currency_code,
          status: "succeeded",
          metadata: { dispute_id: dispute.id, resolution },
        })
        .select("id")
        .single();

      if (pErr || !payoutTx) {
        throw new DomainError("CONFLICT_STATE", "No se pudo registrar el pago al freelancer en el ledger.");
      }

      await admin.from("ledger_entries").insert([
        {
          transaction_id: payoutTx.id,
          contract_id: contract.id,
          milestone_id: milestone.id,
          account_type: "client_escrow",
          entry_type: "debit",
          amount_minor: freelancerAwardMinor,
          currency_code: milestone.currency_code,
          idempotency_key: payoutKey,
        },
        {
          transaction_id: payoutTx.id,
          contract_id: contract.id,
          milestone_id: milestone.id,
          account_type: "freelancer_payable",
          entry_type: "credit",
          amount_minor: freelancerAwardMinor,
          currency_code: milestone.currency_code,
          idempotency_key: payoutKey,
        },
      ]);
    }

    if (clientRefundMinor > 0) {
      const refundKey = `dispute_refund_${dispute.id}`;
      const { data: refundTx, error: rErr } = await admin
        .from("payment_transactions")
        .insert({
          contract_id: contract.id,
          milestone_id: milestone.id,
          actor_profile_id: adminUser.id,
          provider: "internal_ledger",
          idempotency_key: refundKey,
          direction: "refund",
          amount_minor: clientRefundMinor,
          currency_code: milestone.currency_code,
          status: "refunded",
          metadata: { dispute_id: dispute.id, resolution },
        })
        .select("id")
        .single();

      if (rErr || !refundTx) {
        throw new DomainError("CONFLICT_STATE", "No se pudo registrar el reembolso al cliente en el ledger.");
      }

      await admin.from("ledger_entries").insert([
        {
          transaction_id: refundTx.id,
          contract_id: contract.id,
          milestone_id: milestone.id,
          account_type: "client_escrow",
          entry_type: "debit",
          amount_minor: clientRefundMinor,
          currency_code: milestone.currency_code,
          idempotency_key: refundKey,
        },
        {
          transaction_id: refundTx.id,
          contract_id: contract.id,
          milestone_id: milestone.id,
          account_type: "refund_pool",
          entry_type: "credit",
          amount_minor: clientRefundMinor,
          currency_code: milestone.currency_code,
          idempotency_key: refundKey,
        },
      ]);
    }

    const nextMilestoneStatus =
      resolution === "resolved_release"
        ? "released"
        : resolution === "resolved_refund"
          ? "refunded"
          : "partially_refunded";

    await admin
      .from("disputes")
      .update({
        status: resolution,
        freelancer_award_minor: freelancerAwardMinor,
        client_refund_minor: clientRefundMinor,
        resolution_summary: summary,
        resolved_by_admin_id: adminUser.id,
        resolved_at: nowIso,
      })
      .eq("id", dispute.id);

    await admin
      .from("milestones")
      .update({
        status: nextMilestoneStatus,
        released_at: nextMilestoneStatus === "released" ? nowIso : null,
      })
      .eq("id", milestone.id);

    const { data: allMilestones } = await admin
      .from("milestones")
      .select("status")
      .eq("contract_id", contract.id);

    const terminalStatuses = new Set(["released", "refunded", "partially_refunded"]);
    const remaining = (allMilestones ?? []).filter((m) => !terminalStatuses.has(m.status));

    if (remaining.length === 0) {
      const statuses = (allMilestones ?? []).map((m) => m.status);
      const allReleased = statuses.every((s) => s === "released");
      const allRefunded = statuses.every((s) => s === "refunded");

      const nextContractStatus = allReleased
        ? "completed"
        : allRefunded
          ? "refunded"
          : "partially_refunded";

      await admin
        .from("contracts")
        .update({
          status: nextContractStatus,
          completed_at: nextContractStatus === "completed" ? nowIso : null,
        })
        .eq("id", contract.id);

      if (nextContractStatus === "completed") {
        await admin
          .from("projects")
          .update({ status: "completed", updated_at: nowIso })
          .eq("id", contract.project_id);
      }
    } else {
      await admin
        .from("contracts")
        .update({ status: "active" })
        .eq("id", contract.id);
    }

    await admin.from("audit_logs").insert({
      actor_id: adminUser.id,
      entity_type: "dispute",
      entity_id: dispute.id,
      action: "dispute_resolved",
      from_state: dispute.status,
      to_state: resolution,
      payload: {
        milestone_id: milestone.id,
        freelancer_award_minor: freelancerAwardMinor,
        client_refund_minor: clientRefundMinor,
        summary,
      },
    });

    let clientRecipientId = contract.client_profile_id;
    if (!clientRecipientId && contract.organization_id) {
      const { data: org } = await admin
        .from("organizations")
        .select("created_by")
        .eq("id", contract.organization_id)
        .single();
      clientRecipientId = org?.created_by ?? null;
    }

    const notifBody = `Disputa en "${milestone.title}" resuelta (${resolution}). Freelancer: $${(freelancerAwardMinor / 100).toFixed(2)} USD · Cliente: $${(clientRefundMinor / 100).toFixed(2)} USD.`;

    await notifyEvent({
      recipientId: contract.freelancer_id,
      eventType: "dispute_resolved",
      title: "Disputa resuelta por administración",
      body: notifBody,
      entityType: "contract",
      entityId: contract.id,
    }).catch(() => undefined);

    if (clientRecipientId) {
      await notifyEvent({
        recipientId: clientRecipientId,
        eventType: "dispute_resolved",
        title: "Disputa resuelta por administración",
        body: notifBody,
        entityType: "contract",
        entityId: contract.id,
      }).catch(() => undefined);
    }

    revalidatePath("/admin");
    revalidatePath(`/contracts/${contract.id}`);
    return {
      ok: true,
      data: {
        disputeId: dispute.id,
        resolution,
      },
    };
  } catch (err) {
    return toActionError(err);
  }
}
