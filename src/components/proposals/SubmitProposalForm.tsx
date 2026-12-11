"use client";

import { useState, useTransition } from "react";
import { submitProposalAction } from "@/modules/proposals/actions";

interface SubmitProposalFormProps {
  projectId: string;
  modality: "fixed_price" | "milestones";
}

export function SubmitProposalForm({ projectId, modality }: SubmitProposalFormProps) {
  const [isPending, startTransition] = useTransition();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [milestones, setMilestones] = useState([
    { title: modality === "fixed_price" ? "Entrega total" : "Hito 1", description: "", amountUsd: "", dueDays: "7" },
  ]);

  const addMilestone = () => {
    if (modality === "fixed_price" || milestones.length >= 10) return;
    setMilestones((prev) => [
      ...prev,
      { title: `Hito ${prev.length + 1}`, description: "", amountUsd: "", dueDays: "7" },
    ]);
  };

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isPending) return;
    setErrorMsg(null);
    const form = new FormData(e.currentTarget);

    const payload = {
      projectId,
      coverLetter: String(form.get("coverLetter") ?? ""),
      estimatedDays: milestones.reduce((acc, m) => acc + Number(m.dueDays || 0), 0),
      milestones: milestones.map((m) => ({
        title: m.title,
        description: m.description,
        amountMinor: Math.round(Number(m.amountUsd || 0) * 100),
        dueDays: Number(m.dueDays || 1),
      })),
    };

    startTransition(async () => {
      try {
        const res = await submitProposalAction(payload);
        if (!res.ok) setErrorMsg(res.error.message);
      } catch {
        setErrorMsg("Error de red al enviar la propuesta.");
      }
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <label className="block text-sm font-medium">Carta de presentación y enfoque</label>
        <textarea name="coverLetter" rows={4} required className="mt-1 w-full rounded-md border px-3 py-2 text-sm" />
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium">
            {modality === "fixed_price" ? "Pago único (1 hito)" : "Desglose por hitos"}
          </span>
          {modality === "milestones" && (
            <button type="button" onClick={addMilestone} className="text-xs underline">
              + Agregar hito
            </button>
          )}
        </div>

        {milestones.map((m, idx) => (
          <div key={idx} className="grid grid-cols-1 gap-2 rounded-md border p-3 sm:grid-cols-4">
            <input
              value={m.title}
              onChange={(e) => {
                const copy = [...milestones];
                copy[idx].title = e.target.value;
                setMilestones(copy);
              }}
              placeholder="Título"
              required
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              value={m.description}
              onChange={(e) => {
                const copy = [...milestones];
                copy[idx].description = e.target.value;
                setMilestones(copy);
              }}
              placeholder="Entregable del hito"
              required
              className="rounded border px-2 py-1 text-sm sm:col-span-2"
            />
            <input
              type="number"
              min="1"
              step="0.01"
              value={m.amountUsd}
              onChange={(e) => {
                const copy = [...milestones];
                copy[idx].amountUsd = e.target.value;
                setMilestones(copy);
              }}
              placeholder="USD"
              required
              className="rounded border px-2 py-1 text-sm"
            />
          </div>
        ))}
      </div>

      {errorMsg && <p role="alert" className="text-sm text-red-600">{errorMsg}</p>}

      <button
        type="submit"
        disabled={isPending}
        className="rounded-md bg-foreground px-4 py-2 text-sm font-medium text-background disabled:opacity-50"
      >
        {isPending ? "Enviando..." : "Enviar Propuesta"}
      </button>
    </form>
  );
}
