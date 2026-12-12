"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { DomainError, toActionError, type ActionResult } from "@/lib/errors";
import { assertMilestoneTransition, type MilestoneStatus } from "@/lib/state-machine";
import { requireAuthenticatedUser } from "@/modules/auth-profiles/service";
import { notifyEvent } from "@/modules/notifications/service";
import { MockPaymentAdapter } from "@/modules/payments/adapters/mock.adapter";
import { BoliviaQRTransferAdapter } from "@/modules/payments/adapters/bolivia-qr-transfer.adapter";

const fundMilestoneSchema = z
  .object({
    milestoneId: z.string().uuid(),
    provider: z.enum(["mock", "bolivia_qr", "bolivia_transfer"]),
    idempotencyKey: z.string().min(16).max(128),
    proofStoragePath: z.string().min(5).optional(),
  })
  .strict();

const attachPaymentProofSchema = z
  .object({
    transactionId: z.string().uuid(),
    proofStoragePath: z.string().min(5).max(500),
  })
  .strict();

const createUploadUrlSchema = z
  .object({
    contractId: z.string().uuid(),
    bucket: z.enum(["deliverables", "payment-proofs"]),
    fileName: z.string().trim().min(1).max(180),
  })
  .strict();

const getSignedDownloadSchema = z
  .object({
    contractId: z.string().uuid(),
    bucket: z.enum(["deliverables", "payment-proofs"]),
    storagePath: z.string().min(5).max(500),
  })
  .strict();

const submitDeliverableSchema = z
  .object({
    milestoneId: z.string().uuid(),
    deliverableNotes: z.string().trim().min(10, "Describe tu entrega (mín. 10 caracteres)").max(2000),
    deliverablePaths: z.array(z.string().min(5)).min(1, "Adjunta al menos 1 archivo").max(10),
  })
  .strict();

const reviewMilestoneSchema = z
  .object({
    milestoneId: z.string().uuid(),
    decision: z.enum(["approve", "request_changes"]),
    feedback: z.string().trim().max(1500).optional(),
  })
  .strict();

const openDisputeSchema = z
  .object({
    milestoneId: z.string().uuid(),
    reason: z.string().trim().min(20, "Detalla el motivo (mín. 20 caracteres)").max(3000),
  })
  .strict();

async function getAuthorizedContract(contractId: string, userId: string) {
  const admin = createAdminSupabaseClient();
  const { data: contract, error } = await admin
    .from("contracts")
    .select("id, project_id, client_profile_id, organization_id, freelancer_id, status")
    .eq("id", contractId)
    .single();

  if (error || !contract) {
    throw new DomainError("NOT_FOUND", "Contrato no encontrado.");
  }

  let isClient = contract.client_profile_id === userId;
  if (!isClient && contract.organization_id) {
    const { data: member } = await admin
      .from("organization_members")
      .select("role")
      .eq("organization_id", contract.organization_id)
      .eq("profile_id", userId)
      .in("role", ["owner", "hiring_manager", "finance_viewer"])
      .maybeSingle();
    isClient = Boolean(member);
  }

  const isFreelancer = contract.freelancer_id === userId;

  const { data: profile } = await admin
    .from("profiles")
    .select("is_admin")
    .eq("id", userId)
    .single();

  const isAdmin = Boolean(profile?.is_admin);

  if (!isClient && !isFreelancer && !isAdmin) {
    throw new DomainError("FORBIDDEN", "No eres participante de este contrato.");
  }

  return { contract, isClient, isFreelancer, isAdmin };
}

export async function createSignedUploadUrlAction(
  rawInput: unknown
): Promise<ActionResult<{ path: string; token: string }>> {
  try {
    const parsed = createUploadUrlSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError("VALIDATION_ERROR", "Datos de archivo inválidos.");
    }

    const supabase = await createServerSupabaseClient();
    const user = await requireAuthenticatedUser(supabase);
    await getAuthorizedContract(parsed.data.contractId, user.id);

    const safeName = parsed.data.fileName.replace(/[^a-zA-Z0-9._-]/g, "_");
    const objectPath = `${parsed.data.contractId}/${user.id}/${Date.now()}_${safeName}`;

    const admin = createAdminSupabaseClient();
    const { data, error } = await admin.storage
      .from(parsed.data.bucket)
      .createSignedUploadUrl(objectPath);

    if (error || !data) {
      throw new DomainError("INTERNAL_ERROR", "No se pudo preparar la subida del archivo.");
    }

    return { ok: true, data: { path: data.path, token: data.token } };
  } catch (err) {
    return toActionError(err);
  }
}

export async function getSignedDownloadUrlAction(
  rawInput: unknown
): Promise<ActionResult<{ signedUrl: string }>> {
  try {
    const parsed = getSignedDownloadSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError("VALIDATION_ERROR", "Ruta de archivo inválida.");
    }

    const supabase = await createServerSupabaseClient();
    const user = await requireAuthenticatedUser(supabase);
    await getAuthorizedContract(parsed.data.contractId, user.id);

    const admin = createAdminSupabaseClient();
    const { data, error } = await admin.storage
      .from(parsed.data.bucket)
      .createSignedUrl(parsed.data.storagePath, 900, { download: true });

    if (error || !data?.signedUrl) {
      throw new DomainError("INTERNAL_ERROR", "No se pudo generar el enlace de descarga.");
    }

    return { ok: true, data: { signedUrl: data.signedUrl } };
  } catch (err) {
    return toActionError(err);
  }
}

export async function fundMilestoneAction(
  rawInput: unknown
): Promise<
  ActionResult<{
    transactionId: string;
    status: string;
    providerTxRef: string;
    qrInstructions?: {
      referenceCode: string;
      localAmountMinor: number;
      localCurrency: "BOB";
      exchangeRateMicros: number;
    };
  }>
> {
  try {
    const parsed = fundMilestoneSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError("VALIDATION_ERROR", "Datos de fondeo inválidos.");
    }

    const supabase = await createServerSupabaseClient();
    const user = await requireAuthenticatedUser(supabase);
    const admin = createAdminSupabaseClient();

    const { data: milestone, error: msErr } = await admin
      .from("milestones")
      .select("id, contract_id, title, amount_minor, status")
      .eq("id", parsed.data.milestoneId)
      .single();

    if (msErr || !milestone) {
      throw new DomainError("NOT_FOUND", "Hito no encontrado.");
    }

    const { contract, isClient } = await getAuthorizedContract(milestone.contract_id, user.id);
    if (!isClient) {
      throw new DomainError("FORBIDDEN", "Solo el cliente puede fondear hitos.");
    }
    if (milestone.status !== "pending") {
      throw new DomainError("CONFLICT_STATE", "El hito no está pendiente de fondeo.");
    }

    if (parsed.data.provider === "mock" && process.env.NEXT_PUBLIC_ENABLE_MOCK_PAYMENTS !== "true") {
      throw new DomainError("FORBIDDEN", "El simulador Mock está deshabilitado en este entorno.");
    }
    const adapter =
      parsed.data.provider === "mock"
        ? new MockPaymentAdapter()
        : new BoliviaQRTransferAdapter();

    const { data: tx, error: txErr } = await admin
      .from("payment_transactions")
      .insert({
        contract_id: milestone.contract_id,
        milestone_id: milestone.id,
        actor_profile_id: user.id,
        provider: parsed.data.provider,
        idempotency_key: parsed.data.idempotencyKey,
        direction: "inbound_funding",
        amount_minor: milestone.amount_minor,
        currency_code: "USD",
        proof_storage_path: parsed.data.proofStoragePath ?? null,
        status: "initiated",
      })
      .select("id")
      .single();

    if (txErr || !tx) {
      throw new DomainError("CONFLICT_STATE", "No se pudo iniciar la transacción.");
    }

    const intent = await adapter.createFundingIntent({
      transactionId: tx.id,
      milestoneId: milestone.id,
      amountMinorUnits: milestone.amount_minor,
      currency: "USD",
      payerEmail: user.email ?? "",
      idempotencyKey: parsed.data.idempotencyKey,
    });

    if (intent.status === "succeeded") {
      await admin.rpc("confirm_milestone_funding", {
        p_transaction_id: tx.id,
        p_provider_tx_ref: intent.providerTxRef,
        p_actor_id: user.id,
      });

      await notifyEvent({
        recipientId: contract.freelancer_id,
        eventType: "milestone_funded",
        title: "Hito fondeado",
        body: `El hito "${milestone.title}" fue fondeado. Ya puedes iniciar y subir entregables.`,
        entityType: "contract",
        entityId: contract.id,
      }).catch(() => undefined);
    } else {
      await admin
        .from("payment_transactions")
        .update({
          status: intent.status,
          provider_tx_ref: intent.providerTxRef,
          local_amount_minor: intent.qrInstructions?.localAmountMinor ?? null,
          local_currency_code: intent.qrInstructions?.localCurrency ?? null,
          exchange_rate_micros: intent.qrInstructions?.exchangeRateMicros ?? null,
        })
        .eq("id", tx.id);
    }

    revalidatePath(`/contracts/${milestone.contract_id}`);
    return {
      ok: true,
      data: {
        transactionId: tx.id,
        status: intent.status,
        providerTxRef: intent.providerTxRef,
        qrInstructions: "qrInstructions" in intent ? intent.qrInstructions : undefined,
      },
    };
  } catch (err) {
    return toActionError(err);
  }
}

export async function attachPaymentProofAction(
  rawInput: unknown
): Promise<ActionResult<{ transactionId: string }>> {
  try {
    const parsed = attachPaymentProofSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError("VALIDATION_ERROR", "Comprobante inválido.");
    }

    const supabase = await createServerSupabaseClient();
    const user = await requireAuthenticatedUser(supabase);
    const admin = createAdminSupabaseClient();

    const { data: tx, error } = await admin
      .from("payment_transactions")
      .select("id, contract_id, actor_profile_id, status")
      .eq("id", parsed.data.transactionId)
      .single();

    if (error || !tx) {
      throw new DomainError("NOT_FOUND", "Transacción no encontrada.");
    }
    if (tx.actor_profile_id !== user.id) {
      throw new DomainError("FORBIDDEN", "No autorizado para adjuntar comprobante a esta transacción.");
    }

    await admin
      .from("payment_transactions")
      .update({
        proof_storage_path: parsed.data.proofStoragePath,
        updated_at: new Date().toISOString(),
      })
      .eq("id", tx.id);

    revalidatePath(`/contracts/${tx.contract_id}`);
    return { ok: true, data: { transactionId: tx.id } };
  } catch (err) {
    return toActionError(err);
  }
}

export async function submitDeliverableAction(
  rawInput: unknown
): Promise<ActionResult<{ milestoneId: string; status: string }>> {
  try {
    const parsed = submitDeliverableSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError(
        "VALIDATION_ERROR",
        "Revisa las notas y archivos de tu entrega.",
        parsed.error.flatten().fieldErrors
      );
    }

    const supabase = await createServerSupabaseClient();
    const user = await requireAuthenticatedUser(supabase);
    const admin = createAdminSupabaseClient();

    const { data: milestone, error } = await admin
      .from("milestones")
      .select("id, contract_id, title, status")
      .eq("id", parsed.data.milestoneId)
      .single();

    if (error || !milestone) {
      throw new DomainError("NOT_FOUND", "Hito no encontrado.");
    }

    const { contract, isFreelancer } = await getAuthorizedContract(milestone.contract_id, user.id);
    if (!isFreelancer) {
      throw new DomainError("FORBIDDEN", "Solo el freelancer asignado puede subir entregables.");
    }

    assertMilestoneTransition(milestone.status as MilestoneStatus, "submitted_for_review");

    await admin
      .from("milestones")
      .update({
        status: "submitted_for_review",
        deliverable_notes: parsed.data.deliverableNotes,
        deliverable_paths: parsed.data.deliverablePaths,
        submitted_at: new Date().toISOString(),
      })
      .eq("id", milestone.id);

    await admin.from("audit_logs").insert({
      actor_id: user.id,
      entity_type: "milestone",
      entity_id: milestone.id,
      action: "deliverable_submitted",
      from_state: milestone.status,
      to_state: "submitted_for_review",
      payload: { files_count: parsed.data.deliverablePaths.length },
    });

    if (contract.client_profile_id) {
      await notifyEvent({
        recipientId: contract.client_profile_id,
        eventType: "deliverable_submitted",
        title: "Entregable listo para revisión",
        body: `El freelancer subió entregables en "${milestone.title}". Revísalo para aprobar el pago.`,
        entityType: "contract",
        entityId: contract.id,
      }).catch(() => undefined);
    }

    revalidatePath(`/contracts/${milestone.contract_id}`);
    return { ok: true, data: { milestoneId: milestone.id, status: "submitted_for_review" } };
  } catch (err) {
    return toActionError(err);
  }
}

export async function reviewMilestoneAction(
  rawInput: unknown
): Promise<ActionResult<{ milestoneId: string; status: string }>> {
  try {
    const parsed = reviewMilestoneSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError("VALIDATION_ERROR", "Datos de revisión inválidos.");
    }

    const supabase = await createServerSupabaseClient();
    const user = await requireAuthenticatedUser(supabase);
    const admin = createAdminSupabaseClient();

    const { data: milestone, error } = await admin
      .from("milestones")
      .select("id, contract_id, title, status")
      .eq("id", parsed.data.milestoneId)
      .single();

    if (error || !milestone) {
      throw new DomainError("NOT_FOUND", "Hito no encontrado.");
    }

    const { contract, isClient } = await getAuthorizedContract(milestone.contract_id, user.id);
    if (!isClient) {
      throw new DomainError("FORBIDDEN", "Solo el cliente puede aprobar o pedir cambios en el hito.");
    }

    const targetStatus: MilestoneStatus =
      parsed.data.decision === "approve" ? "approved" : "changes_requested";

    assertMilestoneTransition(milestone.status as MilestoneStatus, targetStatus);

    await admin
      .from("milestones")
      .update({
        status: targetStatus,
        approved_at: targetStatus === "approved" ? new Date().toISOString() : null,
      })
      .eq("id", milestone.id);

    if (targetStatus === "approved") {
      await admin.rpc("release_milestone_funds", {
        p_milestone_id: milestone.id,
        p_actor_id: user.id,
        p_idempotency_key: `release_${milestone.id}`,
      });
    }

    await notifyEvent({
      recipientId: contract.freelancer_id,
      eventType: targetStatus === "approved" ? "milestone_released" : "changes_requested",
      title: targetStatus === "approved" ? "Hito aprobado y liberado" : "Cambios solicitados en hito",
      body:
        targetStatus === "approved"
          ? `Se aprobó "${milestone.title}" y se liberó el pago a tu saldo.`
          : `El cliente solicitó ajustes en "${milestone.title}".`,
      entityType: "contract",
      entityId: contract.id,
    }).catch(() => undefined);

    revalidatePath(`/contracts/${milestone.contract_id}`);
    return {
      ok: true,
      data: {
        milestoneId: milestone.id,
        status: targetStatus === "approved" ? "released" : targetStatus,
      },
    };
  } catch (err) {
    return toActionError(err);
  }
}

export async function openDisputeAction(
  rawInput: unknown
): Promise<ActionResult<{ disputeId: string }>> {
  try {
    const parsed = openDisputeSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError(
        "VALIDATION_ERROR",
        "Debes describir el motivo de la disputa (mín. 20 caracteres).",
        parsed.error.flatten().fieldErrors
      );
    }

    const supabase = await createServerSupabaseClient();
    const user = await requireAuthenticatedUser(supabase);
    const admin = createAdminSupabaseClient();

    const { data: milestone, error } = await admin
      .from("milestones")
      .select("id, contract_id, status")
      .eq("id", parsed.data.milestoneId)
      .single();

    if (error || !milestone) {
      throw new DomainError("NOT_FOUND", "Hito no encontrado.");
    }

    await getAuthorizedContract(milestone.contract_id, user.id);
    assertMilestoneTransition(milestone.status as MilestoneStatus, "disputed");

    const { data: dispute, error: dispErr } = await admin
      .from("disputes")
      .insert({
        contract_id: milestone.contract_id,
        milestone_id: milestone.id,
        opened_by_profile_id: user.id,
        reason: parsed.data.reason,
        status: "open",
      })
      .select("id")
      .single();

    if (dispErr || !dispute) {
      throw new DomainError("INTERNAL_ERROR", "No se pudo registrar la disputa.");
    }

    await admin.from("milestones").update({ status: "disputed" }).eq("id", milestone.id);
    await admin.from("contracts").update({ status: "disputed" }).eq("id", milestone.contract_id);

    await admin.from("audit_logs").insert({
      actor_id: user.id,
      entity_type: "dispute",
      entity_id: dispute.id,
      action: "dispute_opened",
      from_state: milestone.status,
      to_state: "disputed",
      payload: { milestone_id: milestone.id },
    });

    revalidatePath(`/contracts/${milestone.contract_id}`);
    return { ok: true, data: { disputeId: dispute.id as string } };
  } catch (err) {
    return toActionError(err);
  }
}
