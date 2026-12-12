"use client";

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
          router.push(`/projects/${res.data.projectId}`);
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
              className={`rounded-full border px-3 py-1 text-xs ${
                selectedSkills.includes(s.id) ? "bg-foreground text-background" : "bg-background"
              }`}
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
