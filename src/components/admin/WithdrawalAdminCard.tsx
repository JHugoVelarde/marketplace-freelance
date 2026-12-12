"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { processWithdrawalAction } from "@/modules/wallet/actions";

export interface PendingWithdrawalItem {
  id: string;
  freelancerName: string;
  amountMinor: number;
  currencyCode: string;
  payoutMethod: string;
  payoutDetails: {
    accountHolder?: string;
    bankName?: string;
    accountNumber?: string;
    notes?: string;
  };
  createdAt: string;
}

const METHOD_LABEL: Record<string, string> = {
  bank_transfer_bo: "Transferencia Bancaria Bolivia",
  qr_bolivia: "QR Bolivia",
  bank_transfer_intl: "Transferencia Internacional",
};

export function WithdrawalAdminCard({ item }: { item: PendingWithdrawalItem }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [payoutReference, setPayoutReference] = useState("");
  const [adminNotes, setAdminNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  const handleAction = (decision: "paid" | "rejected") => {
    setError(null);
    startTransition(async () => {
      const res = await processWithdrawalAction({
        withdrawalId: item.id,
        decision,
        payoutReference: decision === "paid" ? payoutReference.trim() : undefined,
        adminNotes: adminNotes.trim() || undefined,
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
          <div className="flex items-center gap-2">
            <span className="font-semibold">{item.freelancerName}</span>
            <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
              Retiro pendiente
            </span>
          </div>
          <p className="text-xs text-muted-foreground">
            Método: <strong className="text-foreground">{METHOD_LABEL[item.payoutMethod] ?? item.payoutMethod}</strong> ·
            Solicitado: {new Date(item.createdAt).toLocaleString("es-BO")}
          </p>
        </div>
        <span className="text-base font-bold">
          ${(item.amountMinor / 100).toFixed(2)} {item.currencyCode}
        </span>
      </div>

      <div className="grid gap-1 rounded border bg-muted/30 p-3 text-xs sm:grid-cols-2">
        <p><strong>Titular:</strong> {item.payoutDetails.accountHolder ?? "—"}</p>
        <p><strong>Banco:</strong> {item.payoutDetails.bankName ?? "—"}</p>
        <p><strong>Cuenta / QR:</strong> {item.payoutDetails.accountNumber ?? "—"}</p>
        {item.payoutDetails.notes && (
          <p><strong>Notas:</strong> {item.payoutDetails.notes}</p>
        )}
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <input
          type="text"
          value={payoutReference}
          onChange={(e) => setPayoutReference(e.target.value)}
          placeholder="Referencia bancaria / Nro. comprobante (para marcar pagado)"
          className="rounded border bg-background px-2.5 py-1.5 text-xs"
        />
        <input
          type="text"
          value={adminNotes}
          onChange={(e) => setAdminNotes(e.target.value)}
          placeholder="Notas para el freelancer (opcional / motivo de rechazo)"
          className="rounded border bg-background px-2.5 py-1.5 text-xs"
        />
      </div>

      {error && (
        <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={isPending}
          onClick={() => handleAction("paid")}
          className="rounded bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          {isPending ? "Procesando..." : "Marcar como pagado"}
        </button>
        <button
          type="button"
          disabled={isPending}
          onClick={() => handleAction("rejected")}
          className="rounded border border-red-300 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
        >
          Rechazar retiro
        </button>
      </div>
    </div>
  );
}
