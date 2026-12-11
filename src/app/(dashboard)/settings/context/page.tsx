import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { RoleContextSwitcher } from "@/components/auth/RoleContextSwitcher";

export default async function SettingsContextPage() {
  const supabase = await createServerSupabaseClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect("/login");

  const { data: profile } = await supabase
    .from("profiles")
    .select("full_name, active_role, can_act_as_freelancer, country_code")
    .eq("id", userData.user.id)
    .single();

  if (!profile) redirect("/login");

  return (
    <main className="mx-auto max-w-2xl space-y-6 px-4 py-10">
      <h1 className="text-2xl font-bold">Contexto de Cuenta e Identidad Dual</h1>
      <div className="space-y-3 rounded-lg border p-6">
        <p className="text-sm">
          Usuario: <strong>{profile.full_name}</strong> ({profile.country_code})
        </p>
        <RoleContextSwitcher
          activeRole={profile.active_role}
          canActAsFreelancer={profile.can_act_as_freelancer}
        />
      </div>
    </main>
  );
}
