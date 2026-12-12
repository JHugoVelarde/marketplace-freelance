import Link from "next/link";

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
      href={`/projects/${project.id}`}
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
          ${minUsd} – ${maxUsd} {project.currency_code}
        </span>
      </div>

      <p className="mt-3 line-clamp-3 text-sm text-muted-foreground">
        {project.description}
      </p>
    </Link>
  );
}
