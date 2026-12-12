import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { RoleContextSwitcher } from "@/components/auth/RoleContextSwitcher";
import { FreelancerProfileForm } from "@/components/auth/FreelancerProfileForm";
import { OrganizationForm } from "@/components/auth/OrganizationForm";

export const dynamic = "force-dynamic";

export default async function SettingsContextPage() {
  const supabase = await createServerSupabaseClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect("/login");

  const [{ data: profile }, { data: freelancerProfile }, { data: memberships }] =
    await Promise.all([
      supabase
        .from("profiles")
        .select("full_name, active_role, can_act_as_freelancer, country_code")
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

  return (
    <main className="mx-auto max-w-3xl space-y-8 px-4 py-10">
      <h1 className="text-2xl font-bold">Identidad Dual y Cuentas de Empresa</h1>

      <section className="space-y-3 rounded-lg border p-6">
        <h2 className="text-base font-semibold">Contexto Activo</h2>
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
        <h2 className="text-base font-semibold">Mis Cuentas de Empresa</h2>
        {!memberships || memberships.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Aún no perteneces a ninguna cuenta de empresa. Registra una abajo para contratar bajo razón social.
          </p>
        ) : (
          <ul className="space-y-2">
            {memberships.map((m, idx) => {
              const org = Array.isArray(m.organizations) ? m.organizations[0] : m.organizations;
              if (!org) return null;
              return (
                <li key={org.id ?? idx} className="flex items-center justify-between rounded border p-3 text-sm">
                  <div>
                    <p className="font-medium">{org.legal_name}</p>
                    <p className="text-xs text-muted-foreground">
                      {org.tax_id_type}: {org.tax_id} · {org.country_code}
                    </p>
                  </div>
                  <span className="rounded bg-muted px-2 py-0.5 text-xs">{m.role}</span>
                </li>
              );
            })}
          </ul>
        )}
        <div className="pt-2">
          <OrganizationForm />
        </div>
      </section>
    </main>
  );
}
