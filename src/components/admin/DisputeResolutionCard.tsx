"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { resolveDisputeAction } from "@/modules/admin/actions";

export interface OpenDisputeItem {
  id: string;
  contractId: string;
  milestoneTitle: string;
  milestoneAmountMinor: number;
  openedByName: string;
  reason: string;
  status: string;
  createdAt: string;
}

type ResolutionMode = "resolved_release" | "resolved_refund" | "resolved_split";

export function DisputeResolutionCard({ dispute }: { dispute: OpenDisputeItem }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [resolution, setResolution] = useState<ResolutionMode>("resolved_release");
  const [freelancerMinor, setFreelancerMinor] = useState<number>(dispute.milestoneAmountMinor);
  const [clientMinor, setClientMinor] = useState<number>(0);
  const [splitUsdInput, setSplitUsdInput] = useState<string>(
    (Math.floor(dispute.milestoneAmountMinor / 2) / 100).toFixed(2)
  );
  const [summary, setSummary] = useState("");
  const [error, setError] = useState<string | null>(null);

  const handleModeChange = (mode: ResolutionMode) => {
    setResolution(mode);
    setError(null);
    if (mode === "resolved_release") {
      setFreelancerMinor(dispute.milestoneAmountMinor);
      setClientMinor(0);
    } else if (mode === "resolved_refund") {
      setFreelancerMinor(0);
      setClientMinor(dispute.milestoneAmountMinor);
    } else {
      const half = Math.floor(dispute.milestoneAmountMinor / 2);
      setFreelancerMinor(half);
      setClientMinor(dispute.milestoneAmountMinor - half);
      setSplitUsdInput((half / 100).toFixed(2));
    }
  };

  const handleSplitUsdChange = (value: string) => {
    setSplitUsdInput(value);
    const parsed = Number.parseFloat(value);
    if (Number.isNaN(parsed) || parsed < 0) return;
    const cents = Math.round(parsed * 100);
    const clamped = Math.max(0, Math.min(dispute.milestoneAmountMinor, cents));
    setFreelancerMinor(clamped);
    setClientMinor(dispute.milestoneAmountMinor - clamped);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const res = await resolveDisputeAction({
        disputeId: dispute.id,
        resolution,
        freelancerAwardMinor: freelancerMinor,
        clientRefundMinor: clientMinor,
        summary,
      });

      if (!res.ok) {
        setError(res.error.message);
        return;
      }

      router.refresh();
    });
  };

  const sumOk = freelancerMinor + clientMinor === dispute.milestoneAmountMinor;

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-4 rounded-lg border bg-background p-4 text-sm shadow-sm"
    >
      <div className="space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="font-semibold">{dispute.milestoneTitle}</span>
            <span className="rounded bg-red-100 px-2 py-0.5 text-xs font-medium text-red-800">
              {dispute.status === "open" ? "Abierta" : "En revisión"}
            </span>
          </div>
          <span className="font-semibold">
            ${(dispute.milestoneAmountMinor / 100).toFixed(2)} USD en disputa
          </span>
        </div>

        <p className="text-xs text-muted-foreground">
          Abierta por <span className="font-medium text-foreground">{dispute.openedByName}</span> ·{" "}
          {new Date(dispute.createdAt).toLocaleString("es-BO")} ·{" "}
          <Link href={`/contracts/${dispute.contractId}`} className="underline hover:text-foreground">
            Ir al contrato
          </Link>
        </p>

        <div className="rounded border bg-muted/40 p-2.5 text-xs">
          <span className="font-medium">Motivo reportado:</span> {dispute.reason}
        </div>
      </div>

      <div className="space-y-2">
        <label className="block text-xs font-medium">Tipo de resolución</label>
        <div className="grid gap-2 sm:grid-cols-3">
          <button
            type="button"
            onClick={() => handleModeChange("resolved_release")}
            className={`rounded border px-3 py-2 text-left text-xs transition ${
              resolution === "resolved_release"
                ? "border-foreground bg-foreground text-background"
                : "hover:bg-muted"
            }`}
          >
            <div className="font-semibold">Liberar 100%</div>
            <div className="opacity-80">Todo al Freelancer</div>
          </button>

          <button
            type="button"
            onClick={() => handleModeChange("resolved_refund")}
            className={`rounded border px-3 py-2 text-left text-xs transition ${
              resolution === "resolved_refund"
                ? "border-foreground bg-foreground text-background"
                : "hover:bg-muted"
            }`}
          >
            <div className="font-semibold">Reembolsar 100%</div>
            <div className="opacity-80">Todo al Cliente</div>
          </button>

          <button
            type="button"
            onClick={() => handleModeChange("resolved_split")}
            className={`rounded border px-3 py-2 text-left text-xs transition ${
              resolution === "resolved_split"
                ? "border-foreground bg-foreground text-background"
                : "hover:bg-muted"
            }`}
          >
            <div className="font-semibold">Dividir (Split)</div>
            <div className="opacity-80">Reparto exacto en USD</div>
          </button>
        </div>
      </div>

      {resolution === "resolved_split" && (
        <div className="grid gap-3 rounded border bg-muted/30 p-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label className="block text-xs font-medium">Monto al Freelancer (USD)</label>
            <input
              type="number"
              step="0.01"
              min="0.01"
              max={((dispute.milestoneAmountMinor - 1) / 100).toFixed(2)}
              value={splitUsdInput}
              onChange={(e) => handleSplitUsdChange(e.target.value)}
              className="w-full rounded border bg-background px-2.5 py-1.5 text-xs"
            />
          </div>
          <div className="space-y-1">
            <label className="block text-xs font-medium">Reembolso al Cliente (automático)</label>
            <div className="rounded border bg-muted px-2.5 py-1.5 text-xs font-semibold">
              ${(clientMinor / 100).toFixed(2)} USD
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 rounded border bg-muted/20 px-3 py-2 text-xs">
        <span>
          Freelancer: <strong>${(freelancerMinor / 100).toFixed(2)} USD</strong> · Cliente:{" "}
          <strong>${(clientMinor / 100).toFixed(2)} USD</strong>
        </span>
        <span className={sumOk ? "font-medium text-emerald-700" : "font-medium text-red-600"}>
          Total: ${((freelancerMinor + clientMinor) / 100).toFixed(2)} / $
          {(dispute.milestoneAmountMinor / 100).toFixed(2)} USD {sumOk ? "✔" : "✖"}
        </span>
      </div>

      <div className="space-y-1">
        <label className="block text-xs font-medium">
          Dictamen / Resumen de resolución (mín. 15 caracteres)
        </label>
        <textarea
          required
          minLength={15}
          rows={3}
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
          placeholder="Explica la evidencia revisada y el criterio de la resolución..."
          className="w-full rounded border bg-background px-3 py-2 text-xs"
        />
      </div>

      {error && (
        <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={isPending || !sumOk || summary.trim().length < 15}
        className="rounded bg-foreground px-4 py-2 text-xs font-medium text-background disabled:opacity-50"
      >
        {isPending ? "Ejecutando resolución..." : "Ejecutar resolución y registrar en Ledger"}
      </button>
    </form>
  );
}
