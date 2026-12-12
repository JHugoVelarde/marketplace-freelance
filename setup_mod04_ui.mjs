#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const files = [
  {
    path: "src/modules/contracts-milestones/actions.ts",
    content: `"use server";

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
    const objectPath = \`\${parsed.data.contractId}/\${user.id}/\${Date.now()}_\${safeName}\`;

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
      .createSignedUrl(parsed.data.storagePath, 900);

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
        body: \`El hito "\${milestone.title}" fue fondeado. Ya puedes iniciar y subir entregables.\`,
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

    revalidatePath(\`/contracts/\${milestone.contract_id}\`);
    return {
      ok: true,
      data: {
        transactionId: tx.id,
        status: intent.status,
        providerTxRef: intent.providerTxRef,
        qrInstructions: intent.qrInstructions,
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

    revalidatePath(\`/contracts/\${tx.contract_id}\`);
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
        body: \`El freelancer subió entregables en "\${milestone.title}". Revísalo para aprobar el pago.\`,
        entityType: "contract",
        entityId: contract.id,
      }).catch(() => undefined);
    }

    revalidatePath(\`/contracts/\${milestone.contract_id}\`);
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
        p_idempotency_key: \`release_\${milestone.id}\`,
      });
    }

    await notifyEvent({
      recipientId: contract.freelancer_id,
      eventType: targetStatus === "approved" ? "milestone_released" : "changes_requested",
      title: targetStatus === "approved" ? "Hito aprobado y liberado" : "Cambios solicitados en hito",
      body:
        targetStatus === "approved"
          ? \`Se aprobó "\${milestone.title}" y se liberó el pago a tu saldo.\`
          : \`El cliente solicitó ajustes en "\${milestone.title}".\`,
      entityType: "contract",
      entityId: contract.id,
    }).catch(() => undefined);

    revalidatePath(\`/contracts/\${milestone.contract_id}\`);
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

    revalidatePath(\`/contracts/\${milestone.contract_id}\`);
    return { ok: true, data: { disputeId: dispute.id as string } };
  } catch (err) {
    return toActionError(err);
  }
}
`,
  },
  {
    path: "src/components/contracts/MilestoneActionsCard.tsx",
    content: `"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import {
  attachPaymentProofAction,
  createSignedUploadUrlAction,
  fundMilestoneAction,
  getSignedDownloadUrlAction,
  openDisputeAction,
  reviewMilestoneAction,
  submitDeliverableAction,
} from "@/modules/contracts-milestones/actions";

export interface PendingFundingTx {
  id: string;
  provider: string;
  provider_tx_ref: string | null;
  local_amount_minor: number | null;
  local_currency_code: string | null;
  proof_storage_path: string | null;
  status: string;
}

interface MilestoneActionsCardProps {
  contractId: string;
  milestone: {
    id: string;
    position: number;
    title: string;
    description: string;
    amountMinor: number;
    status: string;
    deliverableNotes?: string | null;
    deliverablePaths?: string[];
  };
  pendingTx?: PendingFundingTx | null;
  viewerRole: "client" | "freelancer";
}

export function MilestoneActionsCard({
  contractId,
  milestone,
  pendingTx = null,
  viewerRole,
}: MilestoneActionsCardProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [uploading, setUploading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [provider, setProvider] = useState<"mock" | "bolivia_qr">("bolivia_qr");

  const [deliverableNotes, setDeliverableNotes] = useState("");
  const [uploadedDeliverables, setUploadedDeliverables] = useState<string[]>([]);

  const [showDispute, setShowDispute] = useState(false);
  const [disputeReason, setDisputeReason] = useState("");

  const uploadPrivateFile = async (
    bucket: "deliverables" | "payment-proofs",
    file: File
  ) => {
    setUploading(true);
    setErrorMsg(null);
    try {
      const signedRes = await createSignedUploadUrlAction({
        contractId,
        bucket,
        fileName: file.name,
      });
      if (!signedRes.ok) {
        setErrorMsg(signedRes.error.message);
        return null;
      }
      const supabase = createBrowserSupabaseClient();
      const { error } = await supabase.storage
        .from(bucket)
        .uploadToSignedUrl(signedRes.data.path, signedRes.data.token, file);

      if (error) {
        setErrorMsg(\`Error al subir archivo: \${error.message}\`);
        return null;
      }
      return signedRes.data.path;
    } finally {
      setUploading(false);
    }
  };

  const handleDownload = async (
    bucket: "deliverables" | "payment-proofs",
    storagePath: string
  ) => {
    setErrorMsg(null);
    const res = await getSignedDownloadUrlAction({ contractId, bucket, storagePath });
    if (!res.ok) {
      setErrorMsg(res.error.message);
      return;
    }
    window.open(res.data.signedUrl, "_blank", "noopener,noreferrer");
  };

  const handleFund = () => {
    if (isPending) return;
    setErrorMsg(null);
    setInfoMsg(null);
    const idempotencyKey = \`fund_\${milestone.id}_\${Date.now()}\`;

    startTransition(async () => {
      try {
        const res = await fundMilestoneAction({
          milestoneId: milestone.id,
          provider,
          idempotencyKey,
        });
        if (!res.ok) {
          setErrorMsg(res.error.message);
        } else {
          setInfoMsg(
            res.data.status === "succeeded"
              ? "Hito fondeado correctamente. El freelancer ya puede entregar."
              : \`Instrucción generada (\${res.data.providerTxRef}). Sube tu comprobante de pago abajo.\`
          );
          router.refresh();
        }
      } catch {
        setErrorMsg("Error de red al iniciar el fondeo.");
      }
    });
  };

  const handleProofUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !pendingTx) return;
    const uploadedPath = await uploadPrivateFile("payment-proofs", file);
    if (!uploadedPath) return;

    startTransition(async () => {
      const res = await attachPaymentProofAction({
        transactionId: pendingTx.id,
        proofStoragePath: uploadedPath,
      });
      if (!res.ok) {
        setErrorMsg(res.error.message);
      } else {
        setInfoMsg("Comprobante subido. Un administrador verificará el pago en breve.");
        router.refresh();
      }
    });
  };

  const handleDeliverableFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const uploadedPath = await uploadPrivateFile("deliverables", file);
    if (uploadedPath) {
      setUploadedDeliverables((prev) => [...prev, uploadedPath]);
    }
  };

  const handleSubmitDeliverable = (e: React.FormEvent) => {
    e.preventDefault();
    if (isPending) return;
    setErrorMsg(null);

    startTransition(async () => {
      const res = await submitDeliverableAction({
        milestoneId: milestone.id,
        deliverableNotes,
        deliverablePaths: uploadedDeliverables,
      });
      if (!res.ok) {
        setErrorMsg(res.error.message);
      } else {
        setInfoMsg("Entregable enviado al cliente para revisión.");
        setDeliverableNotes("");
        setUploadedDeliverables([]);
        router.refresh();
      }
    });
  };

  const handleReview = (decision: "approve" | "request_changes") => {
    if (isPending) return;
    setErrorMsg(null);

    startTransition(async () => {
      const res = await reviewMilestoneAction({ milestoneId: milestone.id, decision });
      if (!res.ok) {
        setErrorMsg(res.error.message);
      } else {
        setInfoMsg(
          decision === "approve"
            ? "Hito aprobado y fondos liberados al freelancer."
            : "Se solicitaron cambios al freelancer."
        );
        router.refresh();
      }
    });
  };

  const handleOpenDispute = (e: React.FormEvent) => {
    e.preventDefault();
    if (isPending) return;
    setErrorMsg(null);

    startTransition(async () => {
      const res = await openDisputeAction({
        milestoneId: milestone.id,
        reason: disputeReason,
      });
      if (!res.ok) {
        setErrorMsg(res.error.message);
      } else {
        setShowDispute(false);
        setDisputeReason("");
        setInfoMsg("Disputa abierta. Los fondos quedan retenidos hasta revisión del Admin.");
        router.refresh();
      }
    });
  };

  const canOpenDispute = ["in_progress", "submitted_for_review", "changes_requested"].includes(
    milestone.status
  );

  return (
    <div className="space-y-4 rounded-lg border p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">
            Hito {milestone.position}: {milestone.title}
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">{milestone.description}</p>
        </div>
        <span className="rounded bg-muted px-2.5 py-1 text-xs font-medium">
          \${(milestone.amountMinor / 100).toFixed(2)} USD · {milestone.status}
        </span>
      </div>

      {/* 1. Cliente fondeando hito */}
      {viewerRole === "client" && milestone.status === "pending" && !pendingTx && (
        <div className="flex flex-wrap items-center gap-2 rounded bg-muted/30 p-3">
          <select
            value={provider}
            onChange={(e) => setProvider(e.target.value as "mock" | "bolivia_qr")}
            className="rounded border bg-background px-2 py-1.5 text-xs"
          >
            <option value="bolivia_qr">QR / Transferencia Bolivia (Verificada)</option>
            <option value="mock">Simulador Instantáneo (Mock Dev)</option>
          </select>
          <button
            type="button"
            disabled={isPending}
            onClick={handleFund}
            className="rounded bg-foreground px-3 py-1.5 text-xs font-medium text-background disabled:opacity-50"
          >
            {isPending ? "Procesando..." : "Fondear Hito"}
          </button>
        </div>
      )}

      {/* 1b. Pago QR Bolivia pendiente de comprobante / verificación */}
      {pendingTx && milestone.status === "pending" && (
        <div className="space-y-2 rounded border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
          <p className="font-semibold">
            Pago pendiente de verificación · Referencia: {pendingTx.provider_tx_ref}
          </p>
          {pendingTx.local_amount_minor && (
            <p>
              Monto referencial local: {(pendingTx.local_amount_minor / 100).toFixed(2)}{" "}
              {pendingTx.local_currency_code}
            </p>
          )}
          {viewerRole === "client" && !pendingTx.proof_storage_path && (
            <div className="pt-1">
              <label className="block font-medium">Subir comprobante (imagen o PDF):</label>
              <input
                type="file"
                accept="image/*,.pdf"
                disabled={uploading || isPending}
                onChange={handleProofUpload}
                className="mt-1 text-xs"
              />
            </div>
          )}
          {pendingTx.proof_storage_path && (
            <div className="flex items-center gap-2">
              <span>Comprobante recibido. Esperando aprobación del Admin.</span>
              <button
                type="button"
                onClick={() => handleDownload("payment-proofs", pendingTx.proof_storage_path!)}
                className="underline"
              >
                Ver comprobante
              </button>
            </div>
          )}
        </div>
      )}

      {/* 2. Freelancer subiendo entregable */}
      {viewerRole === "freelancer" &&
        ["in_progress", "changes_requested"].includes(milestone.status) && (
          <form onSubmit={handleSubmitDeliverable} className="space-y-3 rounded border p-3">
            <p className="text-xs font-semibold">Entregar Hito</p>
            <textarea
              rows={3}
              required
              value={deliverableNotes}
              onChange={(e) => setDeliverableNotes(e.target.value)}
              placeholder="Describe lo entregado, enlaces o instrucciones de revisión (mín. 10 caracteres)..."
              className="w-full rounded border px-2.5 py-1.5 text-xs"
            />
            <div>
              <label className="block text-xs font-medium">Adjuntar archivo privado:</label>
              <input
                type="file"
                disabled={uploading || isPending}
                onChange={handleDeliverableFile}
                className="mt-1 text-xs"
              />
              {uploadedDeliverables.length > 0 && (
                <ul className="mt-1 space-y-0.5 text-[11px] text-emerald-700">
                  {uploadedDeliverables.map((p) => (
                    <li key={p}>✔ {p.split("/").pop()}</li>
                  ))}
                </ul>
              )}
            </div>
            <button
              type="submit"
              disabled={isPending || uploading || uploadedDeliverables.length === 0}
              className="rounded bg-foreground px-3 py-1.5 text-xs font-medium text-background disabled:opacity-50"
            >
              {uploading ? "Subiendo archivo..." : isPending ? "Enviando..." : "Enviar Entregable"}
            </button>
          </form>
        )}

      {/* 3. Entregables ya enviados (descarga vía Signed URL 15 min) */}
      {milestone.deliverablePaths && milestone.deliverablePaths.length > 0 && (
        <div className="space-y-1.5 rounded bg-muted/30 p-3 text-xs">
          <p className="font-semibold">Entregables enviados:</p>
          {milestone.deliverableNotes && (
            <p className="whitespace-pre-wrap text-muted-foreground">
              {milestone.deliverableNotes}
            </p>
          )}
          <div className="flex flex-wrap gap-2 pt-1">
            {milestone.deliverablePaths.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => handleDownload("deliverables", p)}
                className="rounded border bg-background px-2.5 py-1 text-xs hover:bg-muted"
              >
                Descargar: {p.split("/").pop()}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 4. Cliente revisando entregable */}
      {viewerRole === "client" && milestone.status === "submitted_for_review" && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={isPending}
            onClick={() => handleReview("approve")}
            className="rounded bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            Aprobar y Liberar Pago
          </button>
          <button
            type="button"
            disabled={isPending}
            onClick={() => handleReview("request_changes")}
            className="rounded border px-3 py-1.5 text-xs font-medium hover:bg-muted disabled:opacity-50"
          >
            Solicitar Cambios
          </button>
        </div>
      )}

      {/* 5. Apertura de disputa */}
      {canOpenDispute && (
        <div className="border-t pt-2">
          {!showDispute ? (
            <button
              type="button"
              onClick={() => setShowDispute(true)}
              className="text-xs text-red-600 hover:underline"
            >
              ¿Problema con este hito? Abrir disputa
            </button>
          ) : (
            <form onSubmit={handleOpenDispute} className="space-y-2 rounded border border-red-200 p-3">
              <textarea
                rows={2}
                required
                value={disputeReason}
                onChange={(e) => setDisputeReason(e.target.value)}
                placeholder="Explica el motivo de la disputa (mín. 20 caracteres)..."
                className="w-full rounded border px-2 py-1 text-xs"
              />
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={isPending}
                  className="rounded bg-red-600 px-3 py-1 text-xs font-medium text-white disabled:opacity-50"
                >
                  Confirmar Disputa
                </button>
                <button
                  type="button"
                  onClick={() => setShowDispute(false)}
                  className="rounded border px-3 py-1 text-xs"
                >
                  Cancelar
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {infoMsg && <p className="text-xs text-emerald-700">{infoMsg}</p>}
      {errorMsg && <p role="alert" className="text-xs text-red-600">{errorMsg}</p>}
    </div>
  );
}
`,
  },
  {
    path: "src/app/(dashboard)/contracts/[id]/page.tsx",
    content: `import { notFound, redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  MilestoneActionsCard,
  type PendingFundingTx,
} from "@/components/contracts/MilestoneActionsCard";
import {
  ConversationThread,
  type ThreadMessage,
} from "@/components/messaging/ConversationThread";
import { ReviewForm } from "@/components/reviews/ReviewForm";

export const dynamic = "force-dynamic";

export default async function ContractDetailPage({
  params,
}: {
  params: { id: string };
}) {
  const supabase = await createServerSupabaseClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect("/login");

  const { data: contract } = await supabase
    .from("contracts")
    .select("id, status, gross_amount_minor, freelancer_id, client_profile_id, organization_id")
    .eq("id", params.id)
    .single();

  if (!contract) notFound();

  const [{ data: milestones }, { data: pendingTxs }, { data: conv }] = await Promise.all([
    supabase
      .from("milestones")
      .select("id, position, title, description, amount_minor, status, deliverable_notes, deliverable_paths")
      .eq("contract_id", contract.id)
      .order("position", { ascending: true }),
    supabase
      .from("payment_transactions")
      .select("id, milestone_id, provider, provider_tx_ref, local_amount_minor, local_currency_code, proof_storage_path, status")
      .eq("contract_id", contract.id)
      .eq("status", "pending_verification"),
    supabase
      .from("conversations")
      .select("id, messages(id, sender_id, body, has_blocked_contact_info, created_at)")
      .eq("contract_id", contract.id)
      .maybeSingle(),
  ]);

  const txByMilestone = new Map<string, PendingFundingTx>();
  for (const tx of pendingTxs ?? []) {
    if (tx.milestone_id) txByMilestone.set(tx.milestone_id, tx);
  }

  const rawMsgs = (conv?.messages ?? []) as ThreadMessage[];
  const sortedMessages = [...rawMsgs].sort(
    (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
  );

  const viewerRole = contract.freelancer_id === userData.user.id ? "freelancer" : "client";
  const isContractActive = contract.status === "active" || contract.status === "completed";

  return (
    <main className="mx-auto max-w-4xl space-y-6 px-4 py-10">
      <div className="rounded-lg border p-6">
        <h1 className="text-2xl font-bold">Detalle de Contrato</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Estado: <strong className="text-foreground">{contract.status}</strong> · Total:{" "}
          <strong className="text-foreground">
            \${(contract.gross_amount_minor / 100).toFixed(2)} USD
          </strong>{" "}
          · Tu rol: {viewerRole === "freelancer" ? "Freelancer" : "Cliente"}
        </p>
      </div>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Hitos y Entregables</h2>
        {(milestones ?? []).map((m) => (
          <MilestoneActionsCard
            key={m.id}
            contractId={contract.id}
            milestone={{
              id: m.id,
              position: m.position,
              title: m.title,
              description: m.description,
              amountMinor: m.amount_minor,
              status: m.status,
              deliverableNotes: m.deliverable_notes,
              deliverablePaths: m.deliverable_paths ?? [],
            }}
            pendingTx={txByMilestone.get(m.id) ?? null}
            viewerRole={viewerRole}
          />
        ))}
      </section>

      {conv?.id && (
        <section>
          <ConversationThread
            conversationId={conv.id}
            currentUserId={userData.user.id}
            messages={sortedMessages}
            isContractActive={isContractActive}
          />
        </section>
      )}

      {contract.status === "completed" && (
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">Calificar Experiencia</h2>
          <ReviewForm contractId={contract.id} />
        </section>
      )}
    </main>
  );
}
`,
  },
  {
    path: "src/app/(dashboard)/contracts/page.tsx",
    content: `import Link from "next/link";
import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function ContractsListPage() {
  const supabase = await createServerSupabaseClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect("/login");

  const { data: contracts } = await supabase
    .from("contracts")
    .select("id, status, gross_amount_minor, freelancer_id, created_at, projects(title)")
    .order("created_at", { ascending: false })
    .limit(50);

  return (
    <main className="mx-auto max-w-4xl space-y-6 px-4 py-10">
      <h1 className="text-2xl font-bold">Mis Contratos</h1>

      {!contracts || contracts.length === 0 ? (
        <p className="rounded-lg border p-6 text-sm text-muted-foreground">
          Aún no tienes contratos activos o completados.
        </p>
      ) : (
        <div className="space-y-3">
          {contracts.map((c) => {
            const proj = Array.isArray(c.projects) ? c.projects[0] : c.projects;
            const roleLabel = c.freelancer_id === userData.user.id ? "Freelancer" : "Cliente";
            return (
              <Link
                key={c.id}
                href={\`/contracts/\${c.id}\`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-4 hover:bg-muted/20"
              >
                <div>
                  <p className="font-semibold">{proj?.title ?? "Contrato"}</p>
                  <p className="text-xs text-muted-foreground">
                    Rol: {roleLabel} · Estado: {c.status}
                  </p>
                </div>
                <span className="rounded bg-muted px-2.5 py-1 text-xs font-semibold">
                  \${(c.gross_amount_minor / 100).toFixed(2)} USD
                </span>
              </Link>
            );
          })}
        </div>
      )}
    </main>
  );
}
`,
  },
  {
    path: "src/components/layout/Navbar.tsx",
    content: `"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { NotificationBell } from "@/components/notifications/NotificationBell";

export function Navbar() {
  const router = useRouter();
  const [userId, setUserId] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    const supabase = createBrowserSupabaseClient();
    supabase.auth.getUser().then(({ data }) => {
      setUserId(data.user?.id ?? null);
      setUserEmail(data.user?.email ?? null);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      setUserId(session?.user?.id ?? null);
      setUserEmail(session?.user?.email ?? null);
    });

    return () => {
      sub.subscription.unsubscribe();
    };
  }, []);

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    const supabase = createBrowserSupabaseClient();
    await supabase.auth.signOut();
    setUserId(null);
    setUserEmail(null);
    setLoggingOut(false);
    router.push("/login");
    router.refresh();
  };

  return (
    <header className="border-b bg-background">
      <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
        <div className="flex items-center gap-5">
          <Link href="/" className="text-sm font-bold tracking-tight">
            Marketplace Latam
          </Link>
          <nav className="hidden items-center gap-4 text-xs text-muted-foreground sm:flex">
            <Link href="/projects" className="hover:text-foreground">
              Requerimientos
            </Link>
            <Link href="/projects/new" className="hover:text-foreground">
              Publicar
            </Link>
            <Link href="/contracts" className="hover:text-foreground">
              Contratos
            </Link>
            <Link href="/settings/context" className="hover:text-foreground">
              Perfil y Empresas
            </Link>
            <Link href="/admin" className="hover:text-foreground">
              Admin
            </Link>
          </nav>
        </div>

        <div className="flex items-center gap-3">
          {userId && userEmail ? (
            <>
              <NotificationBell userId={userId} />
              <span className="hidden text-xs text-muted-foreground md:inline">
                {userEmail}
              </span>
              <button
                type="button"
                disabled={loggingOut}
                onClick={handleLogout}
                className="rounded border px-2.5 py-1 text-xs font-medium hover:bg-muted disabled:opacity-50"
              >
                {loggingOut ? "Saliendo..." : "Cerrar sesión"}
              </button>
            </>
          ) : (
            <Link
              href="/login"
              className="rounded bg-foreground px-3 py-1.5 text-xs font-medium text-background"
            >
              Iniciar sesión
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}
`,
  },
];

for (const file of files) {
  const fullPath = path.resolve(process.cwd(), file.path);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, file.content, "utf8");
  console.log(`✔ Creado/Actualizado: ${file.path}`);
}

console.log(`\n[MOD-04 UI] Total de archivos escritos: ${files.length}`);