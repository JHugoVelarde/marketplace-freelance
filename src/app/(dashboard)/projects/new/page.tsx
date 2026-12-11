import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { CreateProjectForm } from "@/components/projects/CreateProjectForm";

export default async function NewProjectPage() {
  const supabase = await createServerSupabaseClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect("/login");

  const [{ data: categories }, { data: skills }] = await Promise.all([
    supabase.from("categories").select("id, name").eq("is_active", true).order("id"),
    supabase.from("skills").select("id, name").order("name"),
  ]);

  return (
    <main className="mx-auto max-w-2xl space-y-6 px-4 py-10">
      <h1 className="text-2xl font-bold">Publicar Nuevo Requerimiento</h1>
      <CreateProjectForm categories={categories ?? []} skills={skills ?? []} />
    </main>
  );
}
