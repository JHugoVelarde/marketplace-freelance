#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const files = [
  {
    path: "src/components/projects/ProjectCard.tsx",
    content: `import Link from "next/link";

export interface ProjectListItem {
  id: string;
  title: string;
  description: string;
  modality: "fixed_price" | "milestones";
  budget_min_minor: number;
  budget_max_minor: number;
  currency_code: string;
  category_id: number;
  published_at: string | null;
}

export function ProjectCard({
  project,
  categoryName,
}: {
  project: ProjectListItem;
  categoryName?: string;
}) {
  const minUsd = (project.budget_min_minor / 100).toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
  const maxUsd = (project.budget_max_minor / 100).toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });

  return (
    <Link
      href={\`/projects/\${project.id}\`}
      className="block rounded-lg border p-5 transition hover:border-foreground/40 hover:bg-muted/20"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <h2 className="text-base font-semibold">{project.title}</h2>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {categoryName && (
              <span className="rounded bg-muted px-2 py-0.5 text-foreground">
                {categoryName}
              </span>
            )}
            <span className="rounded border px-2 py-0.5">
              {project.modality === "fixed_price" ? "Precio Fijo (1 hito)" : "Por Hitos"}
            </span>
            {project.published_at && (
              <span>
                Publicado el{" "}
                {new Date(project.published_at).toLocaleDateString("es-BO", {
                  day: "2-digit",
                  month: "short",
                  year: "numeric",
                })}
              </span>
            )}
          </div>
        </div>

        <span className="rounded-md bg-muted px-2.5 py-1 text-xs font-semibold">
          \${minUsd} – \${maxUsd} {project.currency_code}
        </span>
      </div>

      <p className="mt-3 line-clamp-3 text-sm text-muted-foreground">
        {project.description}
      </p>
    </Link>
  );
}
`,
  },
  {
    path: "src/components/projects/ProjectSearchFilters.tsx",
    content: `"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

interface OptionItem {
  id: number;
  name: string;
}

interface ProjectSearchFiltersProps {
  categories: OptionItem[];
  skills: OptionItem[];
  initialValues: {
    q: string;
    category: string;
    modality: string;
    minBudget: string;
    skillIds: number[];
  };
}

export function ProjectSearchFilters({
  categories,
  skills,
  initialValues,
}: ProjectSearchFiltersProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [q, setQ] = useState(initialValues.q);
  const [category, setCategory] = useState(initialValues.category);
  const [modality, setModality] = useState(initialValues.modality);
  const [minBudget, setMinBudget] = useState(initialValues.minBudget);
  const [selectedSkills, setSelectedSkills] = useState<number[]>(initialValues.skillIds);

  const toggleSkill = (id: number) => {
    setSelectedSkills((prev) =>
      prev.includes(id) ? prev.filter((s) => s !== id) : [...prev, id]
    );
  };

  const applyFilters = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const params = new URLSearchParams();
    if (q.trim()) params.set("q", q.trim());
    if (category) params.set("category", category);
    if (modality) params.set("modality", modality);
    if (minBudget.trim()) params.set("minBudget", minBudget.trim());
    if (selectedSkills.length > 0) params.set("skills", selectedSkills.join(","));

    startTransition(() => {
      const qs = params.toString();
      router.push(qs ? \`/projects?\${qs}\` : "/projects");
    });
  };

  const clearFilters = () => {
    setQ("");
    setCategory("");
    setModality("");
    setMinBudget("");
    setSelectedSkills([]);
    startTransition(() => {
      router.push("/projects");
    });
  };

  return (
    <form onSubmit={applyFilters} className="space-y-4 rounded-lg border p-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Buscar por palabra clave..."
          className="rounded-md border px-3 py-2 text-sm"
        />

        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="rounded-md border px-3 py-2 text-sm"
        >
          <option value="">Todas las categorías</option>
          {categories.map((c) => (
            <option key={c.id} value={String(c.id)}>
              {c.name}
            </option>
          ))}
        </select>

        <select
          value={modality}
          onChange={(e) => setModality(e.target.value)}
          className="rounded-md border px-3 py-2 text-sm"
        >
          <option value="">Cualquier modalidad</option>
          <option value="fixed_price">Precio Fijo (1 hito)</option>
          <option value="milestones">Por Hitos Múltiples</option>
        </select>

        <input
          type="number"
          min="0"
          step="10"
          value={minBudget}
          onChange={(e) => setMinBudget(e.target.value)}
          placeholder="Presupuesto mín. (USD)"
          className="rounded-md border px-3 py-2 text-sm"
        />
      </div>

      {skills.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {skills.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => toggleSkill(s.id)}
              className={\`rounded-full border px-2.5 py-0.5 text-xs transition \${
                selectedSkills.includes(s.id)
                  ? "bg-foreground text-background"
                  : "bg-background hover:bg-muted"
              }\`}
            >
              {s.name}
            </button>
          ))}
        </div>
      )}

      <div className="flex items-center gap-2">
        <button
          type="submit"
          disabled={isPending}
          className="rounded-md bg-foreground px-4 py-1.5 text-xs font-medium text-background disabled:opacity-50"
        >
          {isPending ? "Buscando..." : "Aplicar filtros"}
        </button>
        <button
          type="button"
          disabled={isPending}
          onClick={clearFilters}
          className="rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-muted disabled:opacity-50"
        >
          Limpiar
        </button>
      </div>
    </form>
  );
}
`,
  },
  {
    path: "src/app/(public)/projects/page.tsx",
    content: `import Link from "next/link";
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
    return \`/projects?\${params.toString()}\`;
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
`,
  },
  {
    path: "src/components/projects/CreateProjectForm.tsx",
    content: `"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createProjectAction } from "@/modules/projects/actions";

interface CategoryOption {
  id: number;
  name: string;
}

interface SkillOption {
  id: number;
  name: string;
}

interface OrgOption {
  id: string;
  legal_name: string;
}

interface CreateProjectFormProps {
  categories: CategoryOption[];
  skills: SkillOption[];
  organizations?: OrgOption[];
  organizationId?: string | null;
}

export function CreateProjectForm({
  categories,
  skills,
  organizations = [],
  organizationId = null,
}: CreateProjectFormProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [selectedSkills, setSelectedSkills] = useState<number[]>([]);
  const [selectedOrgId, setSelectedOrgId] = useState<string>(organizationId ?? "");

  const toggleSkill = (id: number) => {
    setSelectedSkills((prev) =>
      prev.includes(id) ? prev.filter((s) => s !== id) : [...prev, id]
    );
  };

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>, publishNow: boolean) => {
    e.preventDefault();
    if (isPending) return;

    setErrorMsg(null);
    setFieldErrors({});
    const form = new FormData(e.currentTarget);

    const payload = {
      organizationId: selectedOrgId || null,
      categoryId: Number(form.get("categoryId")),
      title: String(form.get("title") ?? ""),
      description: String(form.get("description") ?? ""),
      modality: String(form.get("modality") ?? "fixed_price"),
      budgetMinMinor: Math.round(Number(form.get("budgetMinUsd") ?? 0) * 100),
      budgetMaxMinor: Math.round(Number(form.get("budgetMaxUsd") ?? 0) * 100),
      skillIds: selectedSkills,
      publishNow,
    };

    startTransition(async () => {
      try {
        const res = await createProjectAction(payload);
        if (!res.ok) {
          setErrorMsg(res.error.message);
          if (res.error.fieldErrors) setFieldErrors(res.error.fieldErrors);
        } else {
          router.push(\`/projects/\${res.data.projectId}\`);
          router.refresh();
        }
      } catch {
        setErrorMsg("Error de red al guardar el requerimiento.");
      }
    });
  };

  if (categories.length === 0) {
    return (
      <p className="rounded-md border p-4 text-sm text-muted-foreground">
        No hay categorías disponibles en este momento.
      </p>
    );
  }

  return (
    <form onSubmit={(e) => handleSubmit(e, true)} className="space-y-4">
      {organizations.length > 0 && (
        <div>
          <label className="block text-sm font-medium">Publicar como</label>
          <select
            value={selectedOrgId}
            onChange={(e) => setSelectedOrgId(e.target.value)}
            className="mt-1 w-full rounded-md border px-3 py-2 text-sm"
          >
            <option value="">Cuenta personal (Cliente Persona)</option>
            {organizations.map((o) => (
              <option key={o.id} value={o.id}>
                Empresa: {o.legal_name}
              </option>
            ))}
          </select>
        </div>
      )}

      <div>
        <label className="block text-sm font-medium">Título del requerimiento</label>
        <input name="title" required className="mt-1 w-full rounded-md border px-3 py-2 text-sm" />
        {fieldErrors.title && <p className="text-xs text-red-600">{fieldErrors.title[0]}</p>}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className="block text-sm font-medium">Categoría</label>
          <select name="categoryId" required className="mt-1 w-full rounded-md border px-3 py-2 text-sm">
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-sm font-medium">Modalidad</label>
          <select name="modality" className="mt-1 w-full rounded-md border px-3 py-2 text-sm">
            <option value="fixed_price">Precio Fijo (1 hito)</option>
            <option value="milestones">Por Hitos Múltiples</option>
          </select>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className="block text-sm font-medium">Presupuesto mínimo (USD)</label>
          <input name="budgetMinUsd" type="number" min="1" step="0.01" required className="mt-1 w-full rounded-md border px-3 py-2 text-sm" />
        </div>
        <div>
          <label className="block text-sm font-medium">Presupuesto máximo (USD)</label>
          <input name="budgetMaxUsd" type="number" min="1" step="0.01" required className="mt-1 w-full rounded-md border px-3 py-2 text-sm" />
          {fieldErrors.budgetMaxMinor && <p className="text-xs text-red-600">{fieldErrors.budgetMaxMinor[0]}</p>}
        </div>
      </div>

      <div>
        <label className="block text-sm font-medium">Habilidades requeridas</label>
        <div className="mt-2 flex flex-wrap gap-2">
          {skills.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => toggleSkill(s.id)}
              className={\`rounded-full border px-3 py-1 text-xs \${
                selectedSkills.includes(s.id) ? "bg-foreground text-background" : "bg-background"
              }\`}
            >
              {s.name}
            </button>
          ))}
        </div>
        {fieldErrors.skillIds && <p className="text-xs text-red-600">{fieldErrors.skillIds[0]}</p>}
      </div>

      <div>
        <label className="block text-sm font-medium">Descripción detallada</label>
        <textarea name="description" rows={5} required className="mt-1 w-full rounded-md border px-3 py-2 text-sm" />
        {fieldErrors.description && <p className="text-xs text-red-600">{fieldErrors.description[0]}</p>}
      </div>

      {errorMsg && <p role="alert" className="text-sm text-red-600">{errorMsg}</p>}

      <button
        type="submit"
        disabled={isPending}
        className="rounded-md bg-foreground px-4 py-2 text-sm font-medium text-background disabled:opacity-50"
      >
        {isPending ? "Publicando..." : "Publicar Requerimiento"}
      </button>
    </form>
  );
}
`,
  },
  {
    path: "src/app/(dashboard)/projects/new/page.tsx",
    content: `import { redirect } from "next/navigation";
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
`,
  },
];

for (const file of files) {
  const fullPath = path.resolve(process.cwd(), file.path);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, file.content, "utf8");
  console.log(`✔ Creado/Actualizado: ${file.path}`);
}

console.log(`\n[MOD-02 UI] Total de archivos escritos: ${files.length}`);