import Link from "next/link";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { searchPublishedProjects } from "@/modules/projects/service";
import { ProjectSearchFilters } from "@/components/projects/ProjectSearchFilters";
import { ProjectCard, type ProjectListItem } from "@/components/projects/ProjectCard";

export const dynamic = "force-dynamic";

interface ProjectsPageProps {
  searchParams: {
    q?: string;
    category?: string;
    modality?: string;
    minBudget?: string;
    skills?: string;
    cursor?: string;
  };
}

export default async function ProjectsPage({ searchParams }: ProjectsPageProps) {
  const supabase = await createServerSupabaseClient();

  const q = (searchParams.q ?? "").trim();
  const categoryId = searchParams.category ? Number(searchParams.category) : undefined;
  const modality =
    searchParams.modality === "fixed_price" || searchParams.modality === "milestones"
      ? searchParams.modality
      : undefined;
  const minBudgetUsd = searchParams.minBudget ? Number(searchParams.minBudget) : undefined;
  const minBudgetMinor =
    minBudgetUsd !== undefined && !Number.isNaN(minBudgetUsd) && minBudgetUsd > 0
      ? Math.round(minBudgetUsd * 100)
      : undefined;
  const skillIds = (searchParams.skills ?? "")
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n > 0);
  const cursor = searchParams.cursor || undefined;

  const [{ data: categories }, { data: skills }, { items, nextCursor }] =
    await Promise.all([
      supabase.from("categories").select("id, name").eq("is_active", true).order("id"),
      supabase.from("skills").select("id, name").order("name"),
      searchPublishedProjects(supabase, {
        query: q || undefined,
        categoryId: categoryId && !Number.isNaN(categoryId) ? categoryId : undefined,
        modality,
        minBudgetMinor,
        skillIds: skillIds.length > 0 ? skillIds : undefined,
        cursor,
        limit: 20,
      }),
    ]);

  const categoryMap = new Map<number, string>(
    (categories ?? []).map((c) => [c.id, c.name])
  );

  const buildNextPageHref = () => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (searchParams.category) params.set("category", searchParams.category);
    if (modality) params.set("modality", modality);
    if (searchParams.minBudget) params.set("minBudget", searchParams.minBudget);
    if (skillIds.length > 0) params.set("skills", skillIds.join(","));
    if (nextCursor) params.set("cursor", nextCursor);
    return `/projects?${params.toString()}`;
  };

  return (
    <main className="mx-auto max-w-5xl space-y-6 px-4 py-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Explorar Requerimientos</h1>
          <p className="text-xs text-muted-foreground">
            Proyectos activos en toda Latinoamérica · Moneda base USD
          </p>
        </div>
        <Link
          href="/projects/new"
          className="rounded-md bg-foreground px-4 py-2 text-xs font-medium text-background"
        >
          Publicar Requerimiento
        </Link>
      </div>

      <ProjectSearchFilters
        categories={categories ?? []}
        skills={skills ?? []}
        initialValues={{
          q,
          category: searchParams.category ?? "",
          modality: modality ?? "",
          minBudget: searchParams.minBudget ?? "",
          skillIds,
        }}
      />

      {items.length === 0 ? (
        <div className="rounded-lg border p-8 text-center">
          <p className="text-sm font-medium">
            No encontramos requerimientos con esos filtros.
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Prueba limpiar los filtros o publica un nuevo requerimiento.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {(items as ProjectListItem[]).map((p) => (
            <ProjectCard
              key={p.id}
              project={p}
              categoryName={categoryMap.get(p.category_id)}
            />
          ))}
        </div>
      )}

      {nextCursor && (
        <div className="flex justify-center pt-2">
          <Link
            href={buildNextPageHref()}
            className="rounded-md border px-4 py-2 text-xs font-medium hover:bg-muted"
          >
            Cargar más requerimientos
          </Link>
        </div>
      )}
    </main>
  );
}
