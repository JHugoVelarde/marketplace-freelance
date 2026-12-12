import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { CreateProjectForm } from "@/components/projects/CreateProjectForm";

export const dynamic = "force-dynamic";

export default async function NewProjectPage() {
  const supabase = await createServerSupabaseClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect("/login");

  const [{ data: categories }, { data: skills }, { data: memberships }] =
    await Promise.all([
      supabase.from("categories").select("id, name").eq("is_active", true).order("id"),
      supabase.from("skills").select("id, name").order("name"),
      supabase
        .from("organization_members")
        .select("organizations (id, legal_name)")
        .eq("profile_id", userData.user.id)
        .in("role", ["owner", "hiring_manager"]),
    ]);

  const organizations = (memberships ?? [])
    .map((m) => (Array.isArray(m.organizations) ? m.organizations[0] : m.organizations))
    .filter((o): o is { id: string; legal_name: string } => Boolean(o?.id));

  return (
    <main className="mx-auto max-w-2xl space-y-6 px-4 py-10">
      <h1 className="text-2xl font-bold">Publicar Nuevo Requerimiento</h1>
      <CreateProjectForm
        categories={categories ?? []}
        skills={skills ?? []}
        organizations={organizations}
      />
    </main>
  );
}
