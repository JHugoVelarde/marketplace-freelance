"use client";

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
        setErrorMsg(`Error al subir archivo: ${error.message}`);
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
    const idempotencyKey = `fund_${milestone.id}_${Date.now()}`;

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
              : `Instrucción generada (${res.data.providerTxRef}). Sube tu comprobante de pago abajo.`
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
          ${(milestone.amountMinor / 100).toFixed(2)} USD · {milestone.status}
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
            {process.env.NEXT_PUBLIC_ENABLE_MOCK_PAYMENTS === "true" && (<option value="mock">Simulador Instantáneo (Mock Dev)</option>)}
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
