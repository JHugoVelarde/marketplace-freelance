"use server";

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
    const storagePath = `${user.id}/${Date.now()}-${safeName}`;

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
    revalidatePath(`/freelancers/${user.id}`);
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
        body: `Ahora eres miembro (${parsed.data.role}) de ${org?.legal_name ?? "una empresa"}.`,
        entityType: "organization",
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
