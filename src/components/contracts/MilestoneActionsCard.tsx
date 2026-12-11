"use client";

import { useState, useTransition } from "react";
import { fundMilestoneAction, reviewMilestoneAction } from "@/modules/contracts-milestones/actions";

interface MilestoneActionsCardProps {
  milestone: {
    id: string;
    position: number;
    title: string;
    amountMinor: number;
    status: string;
  };
  viewerRole: "client" | "freelancer";
}

export function MilestoneActionsCard({ milestone, viewerRole }: MilestoneActionsCardProps) {
  const [isPending, startTransition] = useTransition();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [provider, setProvider] = useState<"mock" | "bolivia_qr">("bolivia_qr");

  const handleFund = () => {
    if (isPending) return;
    setErrorMsg(null);
    const idempotencyKey = `fund_${milestone.id}_${Date.now()}`;

    startTransition(async () => {
      try {
        const res = await fundMilestoneAction({
          milestoneId: milestone.id,
          provider,
          idempotencyKey,
        });
        if (!res.ok) setErrorMsg(res.error.message);
      } catch {
        setErrorMsg("Error de red al iniciar el fondeo.");
      }
    });
  };

  const handleReview = (decision: "approve" | "request_changes") => {
    if (isPending) return;
    setErrorMsg(null);

    startTransition(async () => {
      try {
        const res = await reviewMilestoneAction({ milestoneId: milestone.id, decision });
        if (!res.ok) setErrorMsg(res.error.message);
      } catch {
        setErrorMsg("Error de red al procesar la revisión.");
      }
    });
  };

  return (
    <div className="space-y-3 rounded-lg border p-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">
          Hito {milestone.position}: {milestone.title}
        </h3>
        <span className="rounded bg-muted px-2 py-0.5 text-xs font-medium">
          ${(milestone.amountMinor / 100).toFixed(2)} USD · {milestone.status}
        </span>
      </div>

      {viewerRole === "client" && milestone.status === "pending" && (
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={provider}
            onChange={(e) => setProvider(e.target.value as "mock" | "bolivia_qr")}
            className="rounded border px-2 py-1 text-xs"
          >
            <option value="bolivia_qr">QR / Transferencia Bolivia</option>
            <option value="mock">Simulador (Mock Dev)</option>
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

      {viewerRole === "client" && milestone.status === "submitted_for_review" && (
        <div className="flex gap-2">
          <button
            type="button"
            disabled={isPending}
            onClick={() => handleReview("approve")}
            className="rounded bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
          >
            Aprobar y Liberar Pago
          </button>
          <button
            type="button"
            disabled={isPending}
            onClick={() => handleReview("request_changes")}
            className="rounded border px-3 py-1.5 text-xs font-medium disabled:opacity-50"
          >
            Solicitar Cambios
          </button>
        </div>
      )}

      {errorMsg && <p role="alert" className="text-xs text-red-600">{errorMsg}</p>}
    </div>
  );
}
