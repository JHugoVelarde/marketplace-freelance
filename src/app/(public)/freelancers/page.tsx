import Link from "next/link";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

interface FreelancersPageProps {
  searchParams?: {
    q?: string;
    availability?: string;
  };
}

const AVAILABILITY_LABELS: Record<string, { label: string; style: string }> = {
  available: { label: "Disponible", style: "bg-emerald-100 text-emerald-800" },
  busy: { label: "Ocupado", style: "bg-amber-100 text-amber-800" },
  unavailable: { label: "No disponible", style: "bg-muted text-muted-foreground" },
};

export default async function FreelancersDirectoryPage({ searchParams }: FreelancersPageProps) {
  const q = (searchParams?.q ?? "").trim().toLowerCase();
  const availability = (searchParams?.availability ?? "").trim();

  const admin = createAdminSupabaseClient();

  let query = admin
    .from("freelancer_profiles")
    .select(
      "profile_id, headline, bio, hourly_ref_minor, currency_code, availability_status, rating_avg, completed_contracts_count"
    )
    .order("rating_avg", { ascending: false })
    .order("completed_contracts_count", { ascending: false })
    .limit(60);

  if (availability && ["available", "busy", "unavailable"].includes(availability)) {
    query = query.eq("availability_status", availability);
  }

  const { data: fpRows } = await query;
  const rows = fpRows ?? [];

  const profileIds = rows.map((r) => r.profile_id as string);
  const { data: profiles } =
    profileIds.length > 0
      ? await admin
          .from("profiles")
          .select("id, full_name, country_code, avatar_url")
          .in("id", profileIds)
      : { data: [] };

  const profileMap = new Map(
    (profiles ?? []).map((p) => [p.id as string, { fullName: p.full_name as string, countryCode: p.country_code as string, avatarUrl: (p.avatar_url as string | null) ?? null }])
  );

  const filtered = rows.filter((r) => {
    if (!q) return true;
    const prof = profileMap.get(r.profile_id as string);
    const haystack = `${prof?.fullName ?? ""} ${r.headline ?? ""} ${r.bio ?? ""}`.toLowerCase();
    return haystack.includes(q);
  });

  return (
    <main className="mx-auto max-w-5xl space-y-6 px-4 py-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Directorio de Talento Freelance</h1>
          <p className="text-sm text-muted-foreground">
            Explora perfiles verificados, tarifas de referencia y reseñas de contratos completados.
          </p>
        </div>
        <Link
          href="/settings/context"
          className="rounded border px-3 py-1.5 text-xs font-medium hover:bg-muted"
        >
          Editar mi perfil freelancer
        </Link>
      </div>

      {/* Filtros */}
      <form className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/20 p-3">
        <input
          type="text"
          name="q"
          defaultValue={searchParams?.q ?? ""}
          placeholder="Buscar por nombre, especialidad o palabra clave..."
          className="min-w-[220px] flex-1 rounded border bg-background px-3 py-1.5 text-sm"
        />
        <select
          name="availability"
          defaultValue={availability}
          className="rounded border bg-background px-3 py-1.5 text-sm"
        >
          <option value="">Toda disponibilidad</option>
          <option value="available">Disponible</option>
          <option value="busy">Ocupado</option>
          <option value="unavailable">No disponible</option>
        </select>
        <button
          type="submit"
          className="rounded bg-foreground px-4 py-1.5 text-sm font-medium text-background"
        >
          Filtrar
        </button>
      </form>

      {filtered.length === 0 ? (
        <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">
          No se encontraron freelancers que coincidan con tu búsqueda.
        </p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {filtered.map((fp) => {
            const prof = profileMap.get(fp.profile_id as string);
            const badge =
              AVAILABILITY_LABELS[fp.availability_status as string] ?? AVAILABILITY_LABELS.available;
            const ratingNum = Number(fp.rating_avg ?? 0);

            return (
              <Link
                key={fp.profile_id}
                href={`/freelancers/${fp.profile_id}`}
                className="flex flex-col justify-between space-y-3 rounded-lg border p-5 transition hover:border-foreground/40 hover:shadow-sm"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-3">
                      {prof?.avatarUrl ? (
                        <img src={prof.avatarUrl} alt={prof.fullName} className="h-10 w-10 rounded-full border object-cover" />
                      ) : (
                        <div className="flex h-10 w-10 items-center justify-center rounded-full border bg-muted text-xs font-bold">
                          {(prof?.fullName ?? "F").slice(0, 2).toUpperCase()}
                        </div>
                      )}
                      <div>
                        <h2 className="font-semibold">{prof?.fullName ?? "Freelancer"}</h2>
                      <p className="text-xs text-muted-foreground">
                          {prof?.countryCode ?? "LATAM"}
                        </p>
                      </div>
                    </div>
                    <span className={`rounded px-2 py-0.5 text-[11px] font-medium ${badge.style}`}>
                      {badge.label}
                    </span>
                  </div>

                  <p className="text-sm font-medium text-foreground">{fp.headline}</p>
                  <p className="line-clamp-3 text-xs text-muted-foreground">{fp.bio}</p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs text-muted-foreground">
                  <div className="flex items-center gap-3">
                    <span>
                      ★ <strong className="text-foreground">{ratingNum.toFixed(1)}</strong>
                    </span>
                    <span>
                      {fp.completed_contracts_count ?? 0}{" "}
                      {fp.completed_contracts_count === 1 ? "contrato" : "contratos"}
                    </span>
                  </div>
                  {fp.hourly_ref_minor ? (
                    <span className="font-semibold text-foreground">
                      ${(Number(fp.hourly_ref_minor) / 100).toFixed(0)} {fp.currency_code ?? "USD"}/h
                    </span>
                  ) : (
                    <span>Tarifa a convenir</span>
                  )}
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </main>
  );
}
