import Link from "next/link";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { searchPublishedProjects } from "@/modules/projects/service";

export default async function ProjectsPage() {
  const supabase = await createServerSupabaseClient();
  const { items } = await searchPublishedProjects(supabase, { limit: 20 });

  return (
    <main className="mx-auto max-w-4xl space-y-6 px-4 py-10">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Requerimientos Publicados</h1>
        <Link href="/projects/new" className="rounded bg-foreground px-3 py-2 text-xs font-medium text-background">
          Publicar Requerimiento
        </Link>
      </div>

      {items.length === 0 ? (
        <p className="rounded-lg border p-6 text-sm text-muted-foreground">
          Aún no hay requerimientos publicados. ¡Sé el primero en publicar uno!
        </p>
      ) : (
        <div className="space-y-3">
          {items.map((p: { id: string; title: string; description: string; modality: string; budget_min_minor: number; budget_max_minor: number }) => (
            <Link key={p.id} href={`/projects/${p.id}`} className="block rounded-lg border p-4 hover:bg-muted/30">
              <div className="flex items-center justify-between">
                <h2 className="font-semibold">{p.title}</h2>
                <span className="text-xs font-medium">
                  ${(p.budget_min_minor / 100).toFixed(0)} - ${(p.budget_max_minor / 100).toFixed(0)} USD
                </span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">{p.description}</p>
            </Link>
          ))}
        </div>
      )}
    </main>
  );
}
