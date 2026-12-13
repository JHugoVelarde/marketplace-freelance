"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  addOrgMemberByEmailAction,
  removeOrgMemberAction,
  updateOrgMemberRoleAction,
} from "@/modules/auth-profiles/team-avatar-actions";

export interface OrgMemberItem {
  profileId: string;
  fullName: string;
  role: "owner" | "hiring_manager" | "finance_viewer";
}

interface OrganizationTeamManagerProps {
  organizationId: string;
  currentUserRole: "owner" | "hiring_manager" | "finance_viewer";
  members: OrgMemberItem[];
}

const ROLE_LABELS: Record<OrgMemberItem["role"], string> = {
  owner: "Owner",
  hiring_manager: "Hiring Manager",
  finance_viewer: "Finance Viewer",
};

export function OrganizationTeamManager({
  organizationId,
  currentUserRole,
  members,
}: OrganizationTeamManagerProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<OrgMemberItem["role"]>("hiring_manager");
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const isOwner = currentUserRole === "owner";

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);

    startTransition(async () => {
      const res = await addOrgMemberByEmailAction({
        organizationId,
        email,
        role,
      });

      if (!res.ok) {
        setError(res.error.message);
        return;
      }

      setEmail("");
      setInfo("Miembro agregado al equipo.");
      router.refresh();
    });
  };

  const handleRoleChange = (profileId: string, nextRole: OrgMemberItem["role"]) => {
    setError(null);
    setInfo(null);
    startTransition(async () => {
      const res = await updateOrgMemberRoleAction({
        organizationId,
        profileId,
        role: nextRole,
      });
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      router.refresh();
    });
  };

  const handleRemove = (profileId: string) => {
    setError(null);
    setInfo(null);
    startTransition(async () => {
      const res = await removeOrgMemberAction({
        organizationId,
        profileId,
      });
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      router.refresh();
    });
  };

  return (
    <div className="mt-3 space-y-3 border-t pt-3">
      <p className="text-xs font-medium text-muted-foreground">
        Equipo ({members.length})
      </p>

      <ul className="space-y-1.5">
        {members.map((m) => (
          <li
            key={m.profileId}
            className="flex flex-wrap items-center justify-between gap-2 rounded bg-muted/30 px-2.5 py-1.5 text-xs"
          >
            <span className="font-medium">{m.fullName}</span>
            <div className="flex items-center gap-2">
              {isOwner ? (
                <>
                  <select
                    disabled={isPending}
                    value={m.role}
                    onChange={(e) =>
                      handleRoleChange(m.profileId, e.target.value as OrgMemberItem["role"])
                    }
                    className="rounded border bg-background px-2 py-0.5 text-xs"
                  >
                    <option value="owner">Owner</option>
                    <option value="hiring_manager">Hiring Manager</option>
                    <option value="finance_viewer">Finance Viewer</option>
                  </select>
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() => handleRemove(m.profileId)}
                    className="text-red-600 hover:underline disabled:opacity-50"
                  >
                    Quitar
                  </button>
                </>
              ) : (
                <span className="rounded bg-muted px-2 py-0.5">{ROLE_LABELS[m.role]}</span>
              )}
            </div>
          </li>
        ))}
      </ul>

      {isOwner && (
        <form onSubmit={handleAdd} className="flex flex-wrap items-center gap-2 pt-1">
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Correo del miembro registrado..."
            className="min-w-[200px] flex-1 rounded border bg-background px-2.5 py-1 text-xs"
          />
          <select
            value={role}
            onChange={(e) => setRole(e.target.value as OrgMemberItem["role"])}
            className="rounded border bg-background px-2 py-1 text-xs"
          >
            <option value="hiring_manager">Hiring Manager</option>
            <option value="finance_viewer">Finance Viewer</option>
            <option value="owner">Owner</option>
          </select>
          <button
            type="submit"
            disabled={isPending}
            className="rounded bg-foreground px-3 py-1 text-xs font-medium text-background disabled:opacity-50"
          >
            {isPending ? "Agregando..." : "Agregar miembro"}
          </button>
        </form>
      )}

      {error && <p className="text-xs text-red-600">{error}</p>}
      {info && <p className="text-xs text-emerald-700">{info}</p>}
    </div>
  );
}
