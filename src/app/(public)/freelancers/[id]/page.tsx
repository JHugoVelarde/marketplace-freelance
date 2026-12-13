import Link from "next/link";
import { notFound } from "next/navigation";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

interface FreelancerProfilePageProps {
  params: { id: string };
}

const AVAILABILITY_LABELS: Record<string, { label: string; style: string }> = {
  available: { label: "Disponible para nuevos proyectos", style: "bg-emerald-100 text-emerald-800" },
  busy: { label: "Con disponibilidad limitada", style: "bg-amber-100 text-amber-800" },
  unavailable: { label: "No disponible temporalmente", style: "bg-muted text-muted-foreground" },
};

export default async function FreelancerPublicProfilePage({ params }: FreelancerProfilePageProps) {
  const admin = createAdminSupabaseClient();

  const [fpRes, profileRes, skillsRes, reviewsRes] = await Promise.all([
    admin
      .from("freelancer_profiles")
      .select(
        "profile_id, headline, bio, hourly_ref_minor, currency_code, availability_status, portfolio_urls, rating_avg, completed_contracts_count"
      )
      .eq("profile_id", params.id)
      .single(),
    admin
      .from("profiles")
      .select("id, full_name, country_code, avatar_url, created_at")
      .eq("id", params.id)
      .single(),
    admin
      .from("freelancer_skills")
      .select("skill_id, skills(name)")
      .eq("freelancer_id", params.id),
    admin
      .from("reviews")
      .select("id, reviewer_id, rating, comment, published_at")
      .eq("reviewee_id", params.id)
      .eq("is_published", true)
      .order("published_at", { ascending: false })
      .limit(30),
  ]);

  if (fpRes.error || !fpRes.data || !profileRes.data) {
    notFound();
  }

  const fp = fpRes.data;
  const profile = profileRes.data;
  const reviews = reviewsRes.data ?? [];

  const reviewerIds = Array.from(new Set(reviews.map((r) => r.reviewer_id as string)));
  const { data: reviewers } =
    reviewerIds.length > 0
      ? await admin.from("profiles").select("id, full_name").in("id", reviewerIds)
      : { data: [] };

  const reviewerMap = new Map(
    (reviewers ?? []).map((r) => [r.id as string, r.full_name as string])
  );

  const skillNames = (skillsRes.data ?? [])
    .map((row) => {
      const rel = row.skills as { name?: string } | { name?: string }[] | null;
      if (Array.isArray(rel)) return rel[0]?.name;
      return rel?.name;
    })
    .filter((name): name is string => Boolean(name));

  const badge =
    AVAILABILITY_LABELS[fp.availability_status as string] ?? AVAILABILITY_LABELS.available;
  const ratingNum = Number(fp.rating_avg ?? 0);
  const portfolioUrls = (fp.portfolio_urls ?? []) as string[];

  return (
    <main className="mx-auto max-w-4xl space-y-8 px-4 py-10">
      <div>
        <Link href="/freelancers" className="text-xs text-muted-foreground hover:underline">
          ← Volver al directorio de talento
        </Link>
      </div>

      {/* Header */}
      <section className="space-y-4 rounded-xl border p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-3">
              {profile.avatar_url && (
                <img src={profile.avatar_url} alt={profile.full_name} className="h-14 w-14 rounded-full border object-cover" />
              )}
              <h1 className="text-2xl font-bold">{profile.full_name}</h1>
            </div>
            <p className="text-base font-medium text-foreground">{fp.headline}</p>
            <p className="text-xs text-muted-foreground">
              País: {profile.country_code} · Miembro desde{" "}
              {new Date(profile.created_at).toLocaleDateString("es-BO", {
                year: "numeric",
                month: "long",
              })}
            </p>
          </div>
          <span className={`rounded-full px-3 py-1 text-xs font-medium ${badge.style}`}>
            {badge.label}
          </span>
        </div>

        <div className="grid gap-3 border-y py-4 sm:grid-cols-3">
          <div>
            <p className="text-xs text-muted-foreground">Calificación promedio</p>
            <p className="mt-0.5 text-lg font-bold">
              ★ {ratingNum.toFixed(2)}{" "}
              <span className="text-xs font-normal text-muted-foreground">
                ({reviews.length} {reviews.length === 1 ? "reseña" : "reseñas"})
              </span>
            </p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Contratos completados</p>
            <p className="mt-0.5 text-lg font-bold">{fp.completed_contracts_count ?? 0}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Tarifa de referencia</p>
            <p className="mt-0.5 text-lg font-bold">
              {fp.hourly_ref_minor
                ? `$${(Number(fp.hourly_ref_minor) / 100).toFixed(2)} ${fp.currency_code ?? "USD"}/h`
                : "A convenir"}
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <h2 className="text-sm font-semibold">Acerca de</h2>
          <p className="whitespace-pre-line text-sm leading-relaxed text-muted-foreground">
            {fp.bio}
          </p>
        </div>

        {skillNames.length > 0 && (
          <div className="space-y-2">
            <h2 className="text-sm font-semibold">Habilidades</h2>
            <div className="flex flex-wrap gap-2">
              {skillNames.map((name) => (
                <span key={name} className="rounded-full border bg-muted/40 px-3 py-1 text-xs">
                  {name}
                </span>
              ))}
            </div>
          </div>
        )}

        {portfolioUrls.length > 0 && (
          <div className="space-y-2">
            <h2 className="text-sm font-semibold">Portafolio y enlaces</h2>
            <ul className="space-y-1 text-xs">
              {portfolioUrls.map((url) => (
                <li key={url}>
                  <a
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-foreground underline hover:opacity-80"
                  >
                    {url}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="pt-2">
          <Link
            href="/projects/new"
            className="inline-block rounded-md bg-foreground px-4 py-2 text-xs font-medium text-background hover:opacity-90"
          >
            Publicar un proyecto para contratar talento
          </Link>
        </div>
      </section>

      {/* Reseñas verificadas */}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">
          Reseñas verificadas ({reviews.length})
        </h2>
        {reviews.length === 0 ? (
          <p className="rounded-lg border p-5 text-sm text-muted-foreground">
            Este freelancer aún no tiene reseñas publicadas.
          </p>
        ) : (
          <div className="space-y-3">
            {reviews.map((rev) => (
              <div key={rev.id} className="space-y-1.5 rounded-lg border p-4">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold">
                    {reviewerMap.get(rev.reviewer_id as string) ?? "Cliente verificado"}
                  </span>
                  <span className="font-medium text-amber-600">
                    {"★".repeat(Number(rev.rating))}
                    {"☆".repeat(Math.max(0, 5 - Number(rev.rating)))} ({rev.rating}/5)
                  </span>
                </div>
                <p className="text-sm text-muted-foreground">{rev.comment}</p>
                {rev.published_at && (
                  <p className="text-[11px] text-muted-foreground">
                    Publicada el {new Date(rev.published_at).toLocaleDateString("es-BO")}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
