"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { acceptProposalAction } from "@/modules/proposals/actions";

export function AcceptProposalButton({ proposalId }: { proposalId: string }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleAccept = () => {
    if (isPending) return;
    setErrorMsg(null);

    startTransition(async () => {
      try {
        const res = await acceptProposalAction({ proposalId });
        if (!res.ok) {
          setErrorMsg(res.error.message);
        } else {
          router.push(`/contracts/${res.data.contractId}`);
          router.refresh();
        }
      } catch {
        setErrorMsg("Error de red al aceptar la propuesta.");
      }
    });
  };

  return (
    <div className="space-y-1">
      <button
        type="button"
        disabled={isPending}
        onClick={handleAccept}
        className="rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
      >
        {isPending ? "Creando contrato..." : "Aceptar Propuesta y Crear Contrato"}
      </button>
      {errorMsg && <p role="alert" className="text-xs text-red-600">{errorMsg}</p>}
    </div>
  );
}
