"use client";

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
      router.push(qs ? `/projects?${qs}` : "/projects");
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
              className={`rounded-full border px-2.5 py-0.5 text-xs transition ${
                selectedSkills.includes(s.id)
                  ? "bg-foreground text-background"
                  : "bg-background hover:bg-muted"
              }`}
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
