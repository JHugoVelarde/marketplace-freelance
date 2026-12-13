import { redirect } from "next/navigation";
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
