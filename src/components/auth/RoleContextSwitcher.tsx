"use client";

import { useState, useTransition } from "react";
import { switchActiveRoleAction } from "@/modules/auth-profiles/actions";

interface RoleContextSwitcherProps {
  activeRole: "client" | "freelancer";
  canActAsFreelancer: boolean;
}

export function RoleContextSwitcher({
  activeRole,
  canActAsFreelancer,
}: RoleContextSwitcherProps) {
  const [isPending, startTransition] = useTransition();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSwitch = (targetRole: "client" | "freelancer") => {
    if (targetRole === activeRole || isPending) return;
    setErrorMsg(null);

    startTransition(async () => {
      try {
        const res = await switchActiveRoleAction({ targetRole });
        if (!res.ok) {
          setErrorMsg(res.error.message);
        }
      } catch {
        setErrorMsg("Error de red al cambiar de modo. Verifica tu conexión.");
      }
    });
  };

  return (
    <div className="space-y-2">
      <div className="inline-flex rounded-lg border bg-muted p-1">
        <button
          type="button"
          disabled={isPending}
          onClick={() => handleSwitch("client")}
          className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${
            activeRole === "client"
              ? "bg-background shadow-sm text-foreground"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          {isPending && activeRole !== "client" ? "Cambiando..." : "Modo Cliente"}
        </button>

        <button
          type="button"
          disabled={isPending || !canActAsFreelancer}
          onClick={() => handleSwitch("freelancer")}
          title={!canActAsFreelancer ? "Completa tu perfil profesional primero" : undefined}
          className={`rounded-md px-3 py-1.5 text-sm font-medium transition disabled:opacity-50 ${
            activeRole === "freelancer"
              ? "bg-background shadow-sm text-foreground"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          {isPending && activeRole !== "freelancer" ? "Cambiando..." : "Modo Freelancer"}
        </button>
      </div>

      {errorMsg && (
        <p role="alert" className="text-xs text-red-600">
          {errorMsg}
        </p>
      )}
    </div>
  );
}
