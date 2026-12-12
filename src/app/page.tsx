import Link from "next/link";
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
