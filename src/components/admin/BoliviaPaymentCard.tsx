"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  getAdminProofSignedUrlAction,
  verifyBoliviaPaymentAction,
} from "@/modules/admin/actions";

export interface PendingBoliviaTxItem {
  id: string;
  contractId: string;
  milestoneTitle: string;
  payerName: string;
  provider: string;
  providerTxRef: string | null;
  amountMinor: number;
  localAmountMinor: number | null;
  localCurrencyCode: string | null;
  exchangeRateMicros: number | null;
  proofStoragePath: string | null;
  createdAt: string;
}

export function BoliviaPaymentCard({ tx }: { tx: PendingBoliviaTxItem }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [showRejectBox, setShowRejectBox] = useState(false);
  const [rejectionReason, setRejectionReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [proofLoading, setProofLoading] = useState(false);

  const handleOpenProof = async (download: boolean) => {
    if (!tx.proofStoragePath || proofLoading) return;
    setProofLoading(true);
    setError(null);
    const res = await getAdminProofSignedUrlAction({
      storagePath: tx.proofStoragePath,
      download,
    });
    setProofLoading(false);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    window.open(res.data.signedUrl, "_blank", "noopener,noreferrer");
  };

  const handleDecision = (approve: boolean) => {
    setError(null);
    startTransition(async () => {
      const res = await verifyBoliviaPaymentAction({
        transactionId: tx.id,
        approve,
        rejectionReason: approve ? undefined : rejectionReason.trim() || undefined,
      });

      if (!res.ok) {
        setError(res.error.message);
        return;
      }

      router.refresh();
    });
  };

  return (
    <div className="space-y-3 rounded-lg border bg-background p-4 text-sm shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{tx.providerTxRef ?? tx.id.slice(0, 8)}</span>
            <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
              Pendiente de verificación
            </span>
          </div>
          <p className="text-xs text-muted-foreground">
            Hito: <span className="font-medium text-foreground">{tx.milestoneTitle}</span> ·
            Cliente: <span className="font-medium text-foreground">{tx.payerName}</span>
          </p>
          <p className="text-xs text-muted-foreground">
            Monto: <span className="font-semibold text-foreground">${(tx.amountMinor / 100).toFixed(2)} USD</span>
            {tx.localAmountMinor
              ? ` · ${(tx.localAmountMinor / 100).toFixed(2)} ${tx.localCurrencyCode ?? "BOB"}`
              : ""}
            {tx.exchangeRateMicros
              ? ` (TC: ${(tx.exchangeRateMicros / 1_000_000).toFixed(2)})`
              : ""}
          </p>
          <p className="text-[11px] text-muted-foreground">
            Creada: {new Date(tx.createdAt).toLocaleString("es-BO")} ·{" "}
            <Link href={`/contracts/${tx.contractId}`} className="underline hover:text-foreground">
              Ver contrato
            </Link>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {tx.proofStoragePath ? (
            <>
              <button
                type="button"
                disabled={proofLoading}
                onClick={() => handleOpenProof(false)}
                className="rounded border px-3 py-1.5 text-xs font-medium hover:bg-muted disabled:opacity-50"
              >
                {proofLoading ? "Abriendo..." : "Ver comprobante"}
              </button>
              <button
                type="button"
                disabled={proofLoading}
                onClick={() => handleOpenProof(true)}
                className="rounded border px-3 py-1.5 text-xs font-medium hover:bg-muted disabled:opacity-50"
              >
                Descargar
              </button>
            </>
          ) : (
            <span className="rounded border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs text-amber-800">
              Sin comprobante adjunto aún
            </span>
          )}
        </div>
      </div>

      {error && (
        <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </p>
      )}

      {showRejectBox && (
        <div className="space-y-2 rounded border bg-muted/30 p-3">
          <label className="block text-xs font-medium">
            Motivo del rechazo (opcional, se notificará al cliente)
          </label>
          <textarea
            rows={2}
            value={rejectionReason}
            onChange={(e) => setRejectionReason(e.target.value)}
            placeholder="Ej. El monto transferido no coincide o el comprobante es ilegible."
            className="w-full rounded border bg-background px-2.5 py-1.5 text-xs"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isPending}
              onClick={() => handleDecision(false)}
              className="rounded bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50"
            >
              {isPending ? "Rechazando..." : "Confirmar rechazo"}
            </button>
            <button
              type="button"
              disabled={isPending}
              onClick={() => setShowRejectBox(false)}
              className="rounded border px-3 py-1.5 text-xs hover:bg-muted"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {!showRejectBox && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            disabled={isPending}
            onClick={() => handleDecision(true)}
            className="rounded bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {isPending ? "Procesando..." : "Aprobar y fondear hito"}
          </button>
          <button
            type="button"
            disabled={isPending}
            onClick={() => setShowRejectBox(true)}
            className="rounded border border-red-300 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
          >
            Rechazar comprobante
          </button>
        </div>
      )}
    </div>
  );
}
