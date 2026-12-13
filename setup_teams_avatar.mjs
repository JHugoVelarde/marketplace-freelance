import fs from "node:fs";
import path from "node:path";

const files = {
  "src/modules/auth-profiles/team-avatar-actions.ts": `"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { DomainError, toActionError, type ActionResult } from "@/lib/errors";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { requireAuthenticatedUser } from "@/modules/auth-profiles/service";
import { notifyEvent } from "@/modules/notifications/service";

const avatarUploadSchema = z
  .object({
    fileName: z.string().trim().min(1).max(160),
  })
  .strict();

const saveAvatarSchema = z
  .object({
    avatarUrl: z.string().url().max(600),
  })
  .strict();

const addMemberSchema = z
  .object({
    organizationId: z.string().uuid(),
    email: z.string().trim().email("Ingresa un correo electrónico válido."),
    role: z.enum(["owner", "hiring_manager", "finance_viewer"]),
  })
  .strict();

const updateMemberRoleSchema = z
  .object({
    organizationId: z.string().uuid(),
    profileId: z.string().uuid(),
    role: z.enum(["owner", "hiring_manager", "finance_viewer"]),
  })
  .strict();

const removeMemberSchema = z
  .object({
    organizationId: z.string().uuid(),
    profileId: z.string().uuid(),
  })
  .strict();

async function assertOrgOwner(organizationId: string, userId: string) {
  const admin = createAdminSupabaseClient();
  const { data: membership } = await admin
    .from("organization_members")
    .select("role")
    .eq("organization_id", organizationId)
    .eq("profile_id", userId)
    .maybeSingle();

  if (!membership || membership.role !== "owner") {
    throw new DomainError(
      "FORBIDDEN",
      "Solo un Owner de la empresa puede gestionar miembros del equipo."
    );
  }
  return admin;
}

export async function createAvatarUploadUrlAction(
  rawInput: unknown
): Promise<ActionResult<{ path: string; token: string; publicUrl: string }>> {
  try {
    const parsed = avatarUploadSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError("VALIDATION_ERROR", "Nombre de archivo inválido.");
    }

    const ext = parsed.data.fileName.split(".").pop()?.toLowerCase() ?? "";
    if (!["jpg", "jpeg", "png", "webp"].includes(ext)) {
      throw new DomainError(
        "VALIDATION_ERROR",
        "Solo se permiten imágenes JPG, PNG o WebP."
      );
    }

    const supabase = await createServerSupabaseClient();
    const user = await requireAuthenticatedUser(supabase);
    const admin = createAdminSupabaseClient();

    const safeName = parsed.data.fileName.replace(/[^a-zA-Z0-9._-]/g, "_");
    const storagePath = \`\${user.id}/\${Date.now()}-\${safeName}\`;

    const { data, error } = await admin.storage
      .from("avatars")
      .createSignedUploadUrl(storagePath);

    if (error || !data) {
      throw new DomainError("INTERNAL_ERROR", "No se pudo preparar la subida del avatar.");
    }

    const { data: pub } = admin.storage.from("avatars").getPublicUrl(storagePath);

    return {
      ok: true,
      data: {
        path: data.path,
        token: data.token,
        publicUrl: pub.publicUrl,
      },
    };
  } catch (err) {
    return toActionError(err);
  }
}

export async function saveAvatarUrlAction(
  rawInput: unknown
): Promise<ActionResult<{ avatarUrl: string }>> {
  try {
    const parsed = saveAvatarSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError("VALIDATION_ERROR", "URL de avatar inválida.");
    }

    if (!parsed.data.avatarUrl.includes("/storage/v1/object/public/avatars/")) {
      throw new DomainError("VALIDATION_ERROR", "La imagen debe almacenarse en el bucket avatars.");
    }

    const supabase = await createServerSupabaseClient();
    const user = await requireAuthenticatedUser(supabase);
    const admin = createAdminSupabaseClient();

    const { error } = await admin
      .from("profiles")
      .update({ avatar_url: parsed.data.avatarUrl, updated_at: new Date().toISOString() })
      .eq("id", user.id);

    if (error) {
      throw new DomainError("INTERNAL_ERROR", "No se pudo guardar el avatar en tu perfil.");
    }

    revalidatePath("/settings/context");
    revalidatePath("/freelancers");
    revalidatePath(\`/freelancers/\${user.id}\`);
    return { ok: true, data: { avatarUrl: parsed.data.avatarUrl } };
  } catch (err) {
    return toActionError(err);
  }
}

export async function addOrgMemberByEmailAction(
  rawInput: unknown
): Promise<ActionResult<{ profileId: string }>> {
  try {
    const parsed = addMemberSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError("VALIDATION_ERROR", "Revisa el correo y el rol seleccionado.");
    }

    const supabase = await createServerSupabaseClient();
    const user = await requireAuthenticatedUser(supabase);
    const admin = await assertOrgOwner(parsed.data.organizationId, user.id);

    const { data: usersPage, error: listErr } = await admin.auth.admin.listUsers({
      page: 1,
      perPage: 1000,
    });

    if (listErr) {
      throw new DomainError("INTERNAL_ERROR", "No se pudo buscar el usuario por correo.");
    }

    const targetEmail = parsed.data.email.toLowerCase();
    const targetUser = usersPage.users.find(
      (u) => (u.email ?? "").toLowerCase() === targetEmail
    );

    if (!targetUser) {
      throw new DomainError(
        "NOT_FOUND",
        "No existe una cuenta registrada con ese correo. Pídele que cree su cuenta en /login primero."
      );
    }

    const { data: org } = await admin
      .from("organizations")
      .select("legal_name")
      .eq("id", parsed.data.organizationId)
      .single();

    const { error: upsertErr } = await admin
      .from("organization_members")
      .upsert(
        {
          organization_id: parsed.data.organizationId,
          profile_id: targetUser.id,
          role: parsed.data.role,
        },
        { onConflict: "organization_id,profile_id" }
      );

    if (upsertErr) {
      throw new DomainError("INTERNAL_ERROR", "No se pudo agregar el miembro a la empresa.");
    }

    await admin.from("audit_logs").insert({
      actor_id: user.id,
      entity_type: "organization",
      entity_id: parsed.data.organizationId,
      action: "org_member_added",
      from_state: null,
      to_state: parsed.data.role,
      payload: { member_profile_id: targetUser.id, email: targetEmail },
    });

    if (targetUser.id !== user.id) {
      await notifyEvent({
        recipientId: targetUser.id,
        eventType: "org_member_added",
        title: "Te agregaron a una empresa",
        body: \`Ahora eres miembro (\${parsed.data.role}) de \${org?.legal_name ?? "una empresa"}.\`,
        entityType: "project",
        entityId: parsed.data.organizationId,
      }).catch(() => undefined);
    }

    revalidatePath("/settings/context");
    return { ok: true, data: { profileId: targetUser.id } };
  } catch (err) {
    return toActionError(err);
  }
}

export async function updateOrgMemberRoleAction(
  rawInput: unknown
): Promise<ActionResult<{ profileId: string; role: string }>> {
  try {
    const parsed = updateMemberRoleSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError("VALIDATION_ERROR", "Datos de rol inválidos.");
    }

    const supabase = await createServerSupabaseClient();
    const user = await requireAuthenticatedUser(supabase);
    const admin = await assertOrgOwner(parsed.data.organizationId, user.id);

    if (parsed.data.role !== "owner") {
      const { data: owners } = await admin
        .from("organization_members")
        .select("profile_id")
        .eq("organization_id", parsed.data.organizationId)
        .eq("role", "owner");

      const ownerIds = (owners ?? []).map((o) => o.profile_id as string);
      if (ownerIds.length <= 1 && ownerIds.includes(parsed.data.profileId)) {
        throw new DomainError(
          "CONFLICT_STATE",
          "La empresa debe conservar al menos un Owner."
        );
      }
    }

    const { error } = await admin
      .from("organization_members")
      .update({ role: parsed.data.role })
      .eq("organization_id", parsed.data.organizationId)
      .eq("profile_id", parsed.data.profileId);

    if (error) {
      throw new DomainError("INTERNAL_ERROR", "No se pudo actualizar el rol.");
    }

    revalidatePath("/settings/context");
    return { ok: true, data: { profileId: parsed.data.profileId, role: parsed.data.role } };
  } catch (err) {
    return toActionError(err);
  }
}

export async function removeOrgMemberAction(
  rawInput: unknown
): Promise<ActionResult<{ profileId: string }>> {
  try {
    const parsed = removeMemberSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError("VALIDATION_ERROR", "Solicitud inválida.");
    }

    const supabase = await createServerSupabaseClient();
    const user = await requireAuthenticatedUser(supabase);
    const admin = await assertOrgOwner(parsed.data.organizationId, user.id);

    const { data: owners } = await admin
      .from("organization_members")
      .select("profile_id")
      .eq("organization_id", parsed.data.organizationId)
      .eq("role", "owner");

    const ownerIds = (owners ?? []).map((o) => o.profile_id as string);
    if (ownerIds.length <= 1 && ownerIds.includes(parsed.data.profileId)) {
      throw new DomainError(
        "CONFLICT_STATE",
        "No puedes quitar al único Owner de la empresa."
      );
    }

    const { error } = await admin
      .from("organization_members")
      .delete()
      .eq("organization_id", parsed.data.organizationId)
      .eq("profile_id", parsed.data.profileId);

    if (error) {
      throw new DomainError("INTERNAL_ERROR", "No se pudo quitar al miembro.");
    }

    revalidatePath("/settings/context");
    return { ok: true, data: { profileId: parsed.data.profileId } };
  } catch (err) {
    return toActionError(err);
  }
}
`,

  "src/components/auth/AvatarUploader.tsx": `"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import {
  createAvatarUploadUrlAction,
  saveAvatarUrlAction,
} from "@/modules/auth-profiles/team-avatar-actions";

interface AvatarUploaderProps {
  fullName: string;
  initialAvatarUrl: string | null;
}

function getInitials(name: string) {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

export function AvatarUploader({ fullName, initialAvatarUrl }: AvatarUploaderProps) {
  const router = useRouter();
  const [avatarUrl, setAvatarUrl] = useState<string | null>(initialAvatarUrl);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setError(null);
    setSuccess(null);

    if (file.size > 2 * 1024 * 1024) {
      setError("La imagen no debe superar los 2 MB.");
      return;
    }

    setUploading(true);
    try {
      const signedRes = await createAvatarUploadUrlAction({ fileName: file.name });
      if (!signedRes.ok) {
        setError(signedRes.error.message);
        return;
      }

      const supabase = createBrowserSupabaseClient();
      const { error: uploadErr } = await supabase.storage
        .from("avatars")
        .uploadToSignedUrl(signedRes.data.path, signedRes.data.token, file);

      if (uploadErr) {
        setError(\`Error al subir imagen: \${uploadErr.message}\`);
        return;
      }

      const saveRes = await saveAvatarUrlAction({ avatarUrl: signedRes.data.publicUrl });
      if (!saveRes.ok) {
        setError(saveRes.error.message);
        return;
      }

      setAvatarUrl(saveRes.data.avatarUrl);
      setSuccess("Foto de perfil actualizada.");
      router.refresh();
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-4">
      {avatarUrl ? (
        <img
          src={avatarUrl}
          alt={fullName}
          className="h-14 w-14 rounded-full border object-cover"
        />
      ) : (
        <div className="flex h-14 w-14 items-center justify-center rounded-full border bg-muted text-sm font-bold text-foreground">
          {getInitials(fullName) || "U"}
        </div>
      )}

      <div className="space-y-1">
        <label className="inline-block cursor-pointer rounded border px-3 py-1.5 text-xs font-medium hover:bg-muted">
          {uploading ? "Subiendo foto..." : "Cambiar foto de perfil"}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            disabled={uploading}
            onChange={handleFileChange}
            className="hidden"
          />
        </label>
        <p className="text-[11px] text-muted-foreground">JPG, PNG o WebP · Máx. 2 MB</p>
        {error && <p className="text-xs text-red-600">{error}</p>}
        {success && <p className="text-xs text-emerald-700">{success}</p>}
      </div>
    </div>
  );
}
`,

  "src/components/auth/OrganizationTeamManager.tsx": `"use client";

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
`,

  "src/app/(dashboard)/settings/context/page.tsx": `import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { RoleContextSwitcher } from "@/components/auth/RoleContextSwitcher";
import { FreelancerProfileForm } from "@/components/auth/FreelancerProfileForm";
import { OrganizationForm } from "@/components/auth/OrganizationForm";
import { AvatarUploader } from "@/components/auth/AvatarUploader";
import {
  OrganizationTeamManager,
  type OrgMemberItem,
} from "@/components/auth/OrganizationTeamManager";

export const dynamic = "force-dynamic";

export default async function SettingsContextPage() {
  const supabase = await createServerSupabaseClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect("/login");

  const [{ data: profile }, { data: freelancerProfile }, { data: memberships }] =
    await Promise.all([
      supabase
        .from("profiles")
        .select("full_name, avatar_url, active_role, can_act_as_freelancer, country_code")
        .eq("id", userData.user.id)
        .single(),
      supabase
        .from("freelancer_profiles")
        .select("headline, bio, hourly_ref_minor, availability_status, portfolio_urls")
        .eq("profile_id", userData.user.id)
        .maybeSingle(),
      supabase
        .from("organization_members")
        .select("role, organizations (id, legal_name, trade_name, tax_id, tax_id_type, country_code)")
        .eq("profile_id", userData.user.id),
    ]);

  if (!profile) redirect("/login");

  const orgList = (memberships ?? [])
    .map((m) => {
      const org = Array.isArray(m.organizations) ? m.organizations[0] : m.organizations;
      if (!org) return null;
      return {
        role: m.role as OrgMemberItem["role"],
        org,
      };
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item));

  const orgIds = orgList.map((o) => o.org.id as string);
  const membersByOrg = new Map<string, OrgMemberItem[]>();

  if (orgIds.length > 0) {
    const admin = createAdminSupabaseClient();
    const { data: allOrgMembers } = await admin
      .from("organization_members")
      .select("organization_id, profile_id, role")
      .in("organization_id", orgIds);

    const memberProfileIds = Array.from(
      new Set((allOrgMembers ?? []).map((m) => m.profile_id as string))
    );
    const { data: memberProfiles } =
      memberProfileIds.length > 0
        ? await admin.from("profiles").select("id, full_name").in("id", memberProfileIds)
        : { data: [] };

    const nameMap = new Map(
      (memberProfiles ?? []).map((p) => [p.id as string, p.full_name as string])
    );

    for (const row of allOrgMembers ?? []) {
      const list = membersByOrg.get(row.organization_id as string) ?? [];
      list.push({
        profileId: row.profile_id as string,
        fullName: nameMap.get(row.profile_id as string) ?? "Miembro",
        role: row.role as OrgMemberItem["role"],
      });
      membersByOrg.set(row.organization_id as string, list);
    }
  }

  return (
    <main className="mx-auto max-w-3xl space-y-8 px-4 py-10">
      <h1 className="text-2xl font-bold">Identidad Dual y Cuentas de Empresa</h1>

      <section className="space-y-4 rounded-lg border p-6">
        <h2 className="text-base font-semibold">Tu Perfil y Contexto Activo</h2>
        <AvatarUploader
          fullName={profile.full_name}
          initialAvatarUrl={profile.avatar_url ?? null}
        />
        <p className="text-sm text-muted-foreground">
          Usuario: <strong className="text-foreground">{profile.full_name}</strong> ({profile.country_code})
        </p>
        <RoleContextSwitcher
          activeRole={profile.active_role}
          canActAsFreelancer={profile.can_act_as_freelancer}
        />
      </section>

      <section className="space-y-4 rounded-lg border p-6">
        <h2 className="text-base font-semibold">Perfil Profesional (Freelancer)</h2>
        <FreelancerProfileForm initialData={freelancerProfile} />
      </section>

      <section className="space-y-4 rounded-lg border p-6">
        <h2 className="text-base font-semibold">Mis Cuentas de Empresa y Equipos</h2>
        {orgList.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Aún no perteneces a ninguna cuenta de empresa. Registra una abajo para contratar bajo razón social.
          </p>
        ) : (
          <div className="space-y-4">
            {orgList.map(({ org, role }) => (
              <div key={org.id} className="rounded-lg border p-4 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold">{org.legal_name}</p>
                    <p className="text-xs text-muted-foreground">
                      {org.tax_id_type}: {org.tax_id} · {org.country_code}
                    </p>
                  </div>
                  <span className="rounded bg-muted px-2 py-0.5 text-xs font-medium">{role}</span>
                </div>

                <OrganizationTeamManager
                  organizationId={org.id}
                  currentUserRole={role}
                  members={membersByOrg.get(org.id) ?? []}
                />
              </div>
            ))}
          </div>
        )}
        <div className="pt-2">
          <OrganizationForm />
        </div>
      </section>
    </main>
  );
}
`,
};

for (const [relativePath, content] of Object.entries(files)) {
  const fullPath = path.resolve(process.cwd(), relativePath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content, "utf8");
  console.log("✔ Creado/Actualizado:", relativePath);
}

// Parche opcional: mostrar avatar en /freelancers y /freelancers/[id]
const dirPath = path.resolve(process.cwd(), "src/app/(public)/freelancers/page.tsx");
if (fs.existsSync(dirPath)) {
  let dirContent = fs.readFileSync(dirPath, "utf8");
  if (!dirContent.includes("avatar_url")) {
    dirContent = dirContent
      .replace(
        '.select("id, full_name, country_code")',
        '.select("id, full_name, country_code, avatar_url")'
      )
      .replace(
        "{ fullName: p.full_name as string, countryCode: p.country_code as string }",
        "{ fullName: p.full_name as string, countryCode: p.country_code as string, avatarUrl: (p.avatar_url as string | null) ?? null }"
      )
      .replace(
        `<div className="flex items-start justify-between gap-2">
                    <div>
                      <h2 className="font-semibold">{prof?.fullName ?? "Freelancer"}</h2>`,
        `<div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-3">
                      {prof?.avatarUrl ? (
                        <img src={prof.avatarUrl} alt={prof.fullName} className="h-10 w-10 rounded-full border object-cover" />
                      ) : (
                        <div className="flex h-10 w-10 items-center justify-center rounded-full border bg-muted text-xs font-bold">
                          {(prof?.fullName ?? "F").slice(0, 2).toUpperCase()}
                        </div>
                      )}
                      <div>
                        <h2 className="font-semibold">{prof?.fullName ?? "Freelancer"}</h2>`
      )
      .replace(
        `<p className="text-xs text-muted-foreground">
                        {prof?.countryCode ?? "LATAM"}
                      </p>
                    </div>`,
        `<p className="text-xs text-muted-foreground">
                          {prof?.countryCode ?? "LATAM"}
                        </p>
                      </div>
                    </div>`
      );
    fs.writeFileSync(dirPath, dirContent, "utf8");
    console.log("✔ Actualizado: src/app/(public)/freelancers/page.tsx (avatar en tarjetas)");
  }
}

const profPath = path.resolve(process.cwd(), "src/app/(public)/freelancers/[id]/page.tsx");
if (fs.existsSync(profPath)) {
  let profContent = fs.readFileSync(profPath, "utf8");
  if (!profContent.includes("avatar_url")) {
    profContent = profContent
      .replace(
        '.select("id, full_name, country_code, created_at")',
        '.select("id, full_name, country_code, avatar_url, created_at")'
      )
      .replace(
        '<h1 className="text-2xl font-bold">{profile.full_name}</h1>',
        `<div className="flex items-center gap-3">
              {profile.avatar_url && (
                <img src={profile.avatar_url} alt={profile.full_name} className="h-14 w-14 rounded-full border object-cover" />
              )}
              <h1 className="text-2xl font-bold">{profile.full_name}</h1>
            </div>`
      );
    fs.writeFileSync(profPath, profContent, "utf8");
    console.log("✔ Actualizado: src/app/(public)/freelancers/[id]/page.tsx (avatar en perfil)");
  }
}

console.log("\n[Equipos y Avatar] Mejoras aplicadas correctamente.");