import fs from "node:fs";
import path from "node:path";

const files = {
  "src/app/page.tsx": `import Link from "next/link";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

async function getLiveStats() {
  try {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
      return { projects: 0, freelancers: 0, contracts: 0 };
    }
    const admin = createAdminSupabaseClient();
    const [projectsRes, freelancersRes, contractsRes] = await Promise.all([
      admin.from("projects").select("id", { count: "exact", head: true }).eq("status", "published"),
      admin.from("freelancer_profiles").select("profile_id", { count: "exact", head: true }),
      admin.from("contracts").select("id", { count: "exact", head: true }).in("status", ["active", "completed"]),
    ]);
    return {
      projects: projectsRes.count ?? 0,
      freelancers: freelancersRes.count ?? 0,
      contracts: contractsRes.count ?? 0,
    };
  } catch {
    return { projects: 0, freelancers: 0, contracts: 0 };
  }
}

export default async function HomePage() {
  const stats = await getLiveStats();

  return (
    <main className="mx-auto max-w-5xl space-y-16 px-4 py-12 sm:py-16">
      {/* Hero */}
      <section className="space-y-6 text-center">
        <span className="inline-block rounded-full border bg-muted/50 px-3 py-1 text-xs font-medium text-muted-foreground">
          Lanzamiento Latinoamérica · 0% comisión para clientes y freelancers
        </span>
        <h1 className="mx-auto max-w-3xl text-3xl font-bold tracking-tight sm:text-5xl">
          Contrata talento freelance en Latinoamérica con pagos por hitos y total transparencia
        </h1>
        <p className="mx-auto max-w-2xl text-sm text-muted-foreground sm:text-base">
          Publica tu requerimiento, recibe propuestas estructuradas por entregables, coordina por
          mensajería en tiempo real y libera cada pago solo cuando apruebes el trabajo.
        </p>

        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          <Link
            href="/projects/new"
            className="rounded-md bg-foreground px-5 py-2.5 text-sm font-medium text-background hover:opacity-90"
          >
            Publicar requerimiento
          </Link>
          <Link
            href="/projects"
            className="rounded-md border px-5 py-2.5 text-sm font-medium hover:bg-muted"
          >
            Explorar proyectos
          </Link>
          <Link
            href="/freelancers"
            className="rounded-md border px-5 py-2.5 text-sm font-medium hover:bg-muted"
          >
            Ver directorio de talento
          </Link>
        </div>
      </section>

      {/* Live Metrics */}
      <section className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-lg border p-5 text-center">
          <p className="text-3xl font-bold">{stats.projects}</p>
          <p className="mt-1 text-xs text-muted-foreground">Requerimientos abiertos ahora</p>
        </div>
        <div className="rounded-lg border p-5 text-center">
          <p className="text-3xl font-bold">{stats.freelancers}</p>
          <p className="mt-1 text-xs text-muted-foreground">Freelancers verificados en la plataforma</p>
        </div>
        <div className="rounded-lg border p-5 text-center">
          <p className="text-3xl font-bold">{stats.contracts}</p>
          <p className="mt-1 text-xs text-muted-foreground">Contratos activos y completados</p>
        </div>
      </section>

      {/* Cómo funciona */}
      <section className="space-y-6">
        <div className="text-center">
          <h2 className="text-2xl font-bold">Cómo funciona</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Un flujo simple diseñado para proteger tanto a empresas como a profesionales independientes.
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-2 rounded-lg border p-5">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-foreground text-xs font-bold text-background">
              1
            </span>
            <h3 className="font-semibold">Publica y compara propuestas</h3>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Define alcance y modalidad (precio fijo o por hitos). Recibe propuestas aisladas y
              chatea en tiempo real antes de contratar.
            </p>
          </div>
          <div className="space-y-2 rounded-lg border p-5">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-foreground text-xs font-bold text-background">
              2
            </span>
            <h3 className="font-semibold">Fondea cada hito con respaldo</h3>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Fondea en USD o mediante QR / Transferencia verificada en Bolivia. Los fondos quedan
              registrados en un libro contable inmutable hasta la aprobación.
            </p>
          </div>
          <div className="space-y-2 rounded-lg border p-5">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-foreground text-xs font-bold text-background">
              3
            </span>
            <h3 className="font-semibold">Aprueba entregables y califica</h3>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Descarga los archivos desde almacenamiento privado, libera el pago al instante y deja
              una reseña verificada doble ciego.
            </p>
          </div>
        </div>
      </section>

      {/* Garantías */}
      <section className="rounded-xl border bg-muted/30 p-6 sm:p-8">
        <div className="grid gap-6 sm:grid-cols-2">
          <div className="space-y-2">
            <h2 className="text-lg font-bold">Pensado para empresas y talento en Latam</h2>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Usa una sola cuenta para contratar como persona, gestionar múltiples empresas o
              postular como freelancer sin cambiar de usuario.
            </p>
          </div>
          <ul className="space-y-2 text-xs text-muted-foreground">
            <li>✔ 0% comisión de plataforma durante la etapa de lanzamiento.</li>
            <li>✔ Entregables y comprobantes protegidos con enlaces firmados temporales.</li>
            <li>✔ Sistema de mediación y disputas con reparto exacto al centavo.</li>
            <li>✔ Reseñas verificadas únicamente sobre contratos completados.</li>
          </ul>
        </div>
      </section>
    </main>
  );
}
`,

  "src/app/(public)/freelancers/page.tsx": `import Link from "next/link";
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
          .select("id, full_name, country_code")
          .in("id", profileIds)
      : { data: [] };

  const profileMap = new Map(
    (profiles ?? []).map((p) => [p.id as string, { fullName: p.full_name as string, countryCode: p.country_code as string }])
  );

  const filtered = rows.filter((r) => {
    if (!q) return true;
    const prof = profileMap.get(r.profile_id as string);
    const haystack = \`\${prof?.fullName ?? ""} \${r.headline ?? ""} \${r.bio ?? ""}\`.toLowerCase();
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
                href={\`/freelancers/\${fp.profile_id}\`}
                className="flex flex-col justify-between space-y-3 rounded-lg border p-5 transition hover:border-foreground/40 hover:shadow-sm"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h2 className="font-semibold">{prof?.fullName ?? "Freelancer"}</h2>
                      <p className="text-xs text-muted-foreground">
                        {prof?.countryCode ?? "LATAM"}
                      </p>
                    </div>
                    <span className={\`rounded px-2 py-0.5 text-[11px] font-medium \${badge.style}\`}>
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
                      \${(Number(fp.hourly_ref_minor) / 100).toFixed(0)} {fp.currency_code ?? "USD"}/h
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
`,

  "src/app/(public)/freelancers/[id]/page.tsx": `import Link from "next/link";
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
      .select("id, full_name, country_code, created_at")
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
            <h1 className="text-2xl font-bold">{profile.full_name}</h1>
            <p className="text-base font-medium text-foreground">{fp.headline}</p>
            <p className="text-xs text-muted-foreground">
              País: {profile.country_code} · Miembro desde{" "}
              {new Date(profile.created_at).toLocaleDateString("es-BO", {
                year: "numeric",
                month: "long",
              })}
            </p>
          </div>
          <span className={\`rounded-full px-3 py-1 text-xs font-medium \${badge.style}\`}>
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
                ? \`$\${(Number(fp.hourly_ref_minor) / 100).toFixed(2)} \${fp.currency_code ?? "USD"}/h\`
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
`,

  "src/app/api/cron/publish-reviews/route.ts": `import { NextResponse } from "next/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret) {
    const authHeader = request.headers.get("authorization");
    if (authHeader !== \`Bearer \${secret}\`) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  }

  const admin = createAdminSupabaseClient();
  const { data, error } = await admin.rpc("publish_expired_blind_reviews");

  if (error) {
    return NextResponse.json(
      { ok: false, error: error.message },
      { status: 500 }
    );
  }

  return NextResponse.json({
    ok: true,
    publishedCount: Number(data ?? 0),
    executedAt: new Date().toISOString(),
  });
}
`,

  "vercel.json": `{
  "crons": [
    {
      "path": "/api/cron/publish-reviews",
      "schedule": "0 6 * * *"
    }
  ]
}
`,

  ".env.example": `# Supabase
NEXT_PUBLIC_SUPABASE_URL=https://tu-proyecto.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=sb_publishable_...
SUPABASE_SERVICE_ROLE_KEY=sb_secret_...

# Pagos y entorno
# Dejar en "false" en producción para ocultar el Simulador Mock Dev
NEXT_PUBLIC_ENABLE_MOCK_PAYMENTS=false
BOLIVIA_EXCHANGE_RATE_MICROS=6960000

# Cron de reseñas doble ciego (Vercel Cron)
CRON_SECRET=genera-un-token-aleatorio-largo

# Correos transaccionales opcionales (Resend)
RESEND_API_KEY=
EMAIL_FROM=no-reply@tudominio.com
`,

  "src/components/layout/Navbar.tsx": `"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { NotificationBell } from "@/components/notifications/NotificationBell";

export function Navbar() {
  const router = useRouter();
  const [userId, setUserId] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    const supabase = createBrowserSupabaseClient();

    const loadAdminFlag = async (uid: string | null) => {
      if (!uid) {
        setIsAdmin(false);
        return;
      }
      const { data } = await supabase
        .from("profiles")
        .select("is_admin")
        .eq("id", uid)
        .single();
      setIsAdmin(Boolean(data?.is_admin));
    };

    supabase.auth.getUser().then(({ data }) => {
      const uid = data.user?.id ?? null;
      setUserId(uid);
      setUserEmail(data.user?.email ?? null);
      void loadAdminFlag(uid);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      const uid = session?.user?.id ?? null;
      setUserId(uid);
      setUserEmail(session?.user?.email ?? null);
      void loadAdminFlag(uid);
    });

    return () => {
      sub.subscription.unsubscribe();
    };
  }, []);

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    const supabase = createBrowserSupabaseClient();
    await supabase.auth.signOut();
    setUserId(null);
    setUserEmail(null);
    setIsAdmin(false);
    setLoggingOut(false);
    router.push("/login");
    router.refresh();
  };

  return (
    <header className="border-b bg-background">
      <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
        <div className="flex items-center gap-5">
          <Link href="/" className="text-sm font-bold tracking-tight">
            Marketplace Latam
          </Link>
          <nav className="hidden items-center gap-4 text-xs text-muted-foreground sm:flex">
            <Link href="/projects" className="hover:text-foreground">
              Requerimientos
            </Link>
            <Link href="/freelancers" className="hover:text-foreground">
              Talento
            </Link>
            <Link href="/projects/new" className="hover:text-foreground">
              Publicar
            </Link>
            <Link href="/contracts" className="hover:text-foreground">
              Contratos
            </Link>
            <Link href="/settings/context" className="hover:text-foreground">
              Perfil y Empresas
            </Link>
            {isAdmin && (
              <Link href="/admin" className="font-medium text-foreground hover:underline">
                Admin
              </Link>
            )}
          </nav>
        </div>

        <div className="flex items-center gap-3">
          {userId && userEmail ? (
            <>
              <NotificationBell userId={userId} />
              <span className="hidden text-xs text-muted-foreground md:inline">
                {userEmail}
              </span>
              <button
                type="button"
                disabled={loggingOut}
                onClick={handleLogout}
                className="rounded border px-2.5 py-1 text-xs font-medium hover:bg-muted disabled:opacity-50"
              >
                {loggingOut ? "Saliendo..." : "Cerrar sesión"}
              </button>
            </>
          ) : (
            <Link
              href="/login"
              className="rounded bg-foreground px-3 py-1.5 text-xs font-medium text-background"
            >
              Iniciar sesión
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}
`,
};

for (const [relativePath, content] of Object.entries(files)) {
  const fullPath = path.resolve(process.cwd(), relativePath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content, "utf8");
  console.log("✔ Creado/Actualizado:", relativePath);
}

// Parche 1: Ocultar opción "mock" en MilestoneActionsCard.tsx cuando NEXT_PUBLIC_ENABLE_MOCK_PAYMENTS !== "true"
const cardPath = path.resolve(process.cwd(), "src/components/contracts/MilestoneActionsCard.tsx");
if (fs.existsSync(cardPath)) {
  let cardContent = fs.readFileSync(cardPath, "utf8");
  const mockOption = '<option value="mock">Simulador Instantáneo (Mock Dev)</option>';
  if (cardContent.includes(mockOption) && !cardContent.includes("NEXT_PUBLIC_ENABLE_MOCK_PAYMENTS")) {
    cardContent = cardContent.replace(
      mockOption,
      '{process.env.NEXT_PUBLIC_ENABLE_MOCK_PAYMENTS === "true" && (<option value="mock">Simulador Instantáneo (Mock Dev)</option>)}'
    );
    fs.writeFileSync(cardPath, cardContent, "utf8");
    console.log("✔ Actualizado: src/components/contracts/MilestoneActionsCard.tsx (Mock controlado por env)");
  }
}

// Parche 2: Bloqueo servidor para provider "mock" en actions.ts cuando NEXT_PUBLIC_ENABLE_MOCK_PAYMENTS !== "true"
const actionsPath = path.resolve(process.cwd(), "src/modules/contracts-milestones/actions.ts");
if (fs.existsSync(actionsPath)) {
  let actionsContent = fs.readFileSync(actionsPath, "utf8");
  const adapterLine = "const adapter =\n      parsed.data.provider === \"mock\"";
  if (actionsContent.includes(adapterLine) && !actionsContent.includes("NEXT_PUBLIC_ENABLE_MOCK_PAYMENTS")) {
    actionsContent = actionsContent.replace(
      adapterLine,
      'if (parsed.data.provider === "mock" && process.env.NEXT_PUBLIC_ENABLE_MOCK_PAYMENTS !== "true") {\n      throw new DomainError("FORBIDDEN", "El simulador Mock está deshabilitado en este entorno.");\n    }\n    ' + adapterLine
    );
    fs.writeFileSync(actionsPath, actionsContent, "utf8");
    console.log("✔ Actualizado: src/modules/contracts-milestones/actions.ts (Guardia servidor Mock)");
  }
}

console.log("\n[Pre-lanzamiento] Pulido de producción aplicado correctamente.");