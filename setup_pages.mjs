#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const files = [
  {
    path: "src/components/auth/AuthForm.tsx",
    content: `"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";

export function AuthForm() {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (loading) return;
    setLoading(true);
    setErrorMsg(null);
    setMessage(null);

    const form = new FormData(e.currentTarget);
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");
    const fullName = String(form.get("fullName") ?? "").trim();
    const countryCode = String(form.get("countryCode") ?? "BO").toUpperCase();

    const supabase = createBrowserSupabaseClient();

    try {
      if (mode === "login") {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        router.push("/projects");
        router.refresh();
      } else {
        const { error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: { full_name: fullName, country_code: countryCode },
          },
        });
        if (error) throw error;
        setMessage("Cuenta creada. Revisa tu correo para confirmar o inicia sesión si la confirmación está desactivada.");
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "Error de autenticación.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-md space-y-4 rounded-lg border p-6">
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setMode("login")}
          className={\`flex-1 rounded py-1.5 text-sm font-medium \${mode === "login" ? "bg-foreground text-background" : "border"}\`}
        >
          Iniciar sesión
        </button>
        <button
          type="button"
          onClick={() => setMode("signup")}
          className={\`flex-1 rounded py-1.5 text-sm font-medium \${mode === "signup" ? "bg-foreground text-background" : "border"}\`}
        >
          Crear cuenta
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-3">
        {mode === "signup" && (
          <>
            <div>
              <label className="block text-sm font-medium">Nombre completo</label>
              <input name="fullName" required className="mt-1 w-full rounded border px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-sm font-medium">País (ISO 2 letras, ej. BO, CO, MX)</label>
              <input name="countryCode" defaultValue="BO" maxLength={2} required className="mt-1 w-full rounded border px-3 py-2 text-sm uppercase" />
            </div>
          </>
        )}
        <div>
          <label className="block text-sm font-medium">Correo electrónico</label>
          <input name="email" type="email" required className="mt-1 w-full rounded border px-3 py-2 text-sm" />
        </div>
        <div>
          <label className="block text-sm font-medium">Contraseña</label>
          <input name="password" type="password" minLength={6} required className="mt-1 w-full rounded border px-3 py-2 text-sm" />
        </div>

        {errorMsg && <p role="alert" className="text-xs text-red-600">{errorMsg}</p>}
        {message && <p className="text-xs text-emerald-700">{message}</p>}

        <button
          type="submit"
          disabled={loading}
          className="w-full rounded bg-foreground py-2 text-sm font-medium text-background disabled:opacity-50"
        >
          {loading ? "Procesando..." : mode === "login" ? "Entrar" : "Registrarme"}
        </button>
      </form>
    </div>
  );
}
`,
  },
  {
    path: "src/app/(auth)/login/page.tsx",
    content: `import { AuthForm } from "@/components/auth/AuthForm";

export default function LoginPage() {
  return (
    <main className="mx-auto max-w-4xl px-4 py-12">
      <h1 className="mb-6 text-center text-2xl font-bold">Marketplace Freelance Latam</h1>
      <AuthForm />
    </main>
  );
}
`,
  },
  {
    path: "src/app/page.tsx",
    content: `import Link from "next/link";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export default async function HomePage() {
  const supabase = await createServerSupabaseClient();
  const { data } = await supabase.auth.getUser();

  return (
    <main className="mx-auto max-w-4xl space-y-6 px-4 py-12">
      <h1 className="text-3xl font-bold">Marketplace Freelance Latinoamérica</h1>
      <p className="text-sm text-muted-foreground">
        {data.user ? \`Sesión activa: \${data.user.email}\` : "No has iniciado sesión."}
      </p>

      <nav className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Link href="/projects" className="rounded-lg border p-4 hover:bg-muted/40">
          <h2 className="font-semibold">Explorar Requerimientos</h2>
          <p className="text-xs text-muted-foreground">Proyectos publicados en USD</p>
        </Link>
        <Link href="/projects/new" className="rounded-lg border p-4 hover:bg-muted/40">
          <h2 className="font-semibold">Publicar Requerimiento</h2>
          <p className="text-xs text-muted-foreground">Precio fijo (1 hito) o por hitos</p>
        </Link>
        <Link href="/settings/context" className="rounded-lg border p-4 hover:bg-muted/40">
          <h2 className="font-semibold">Identidad Dual y Empresas</h2>
          <p className="text-xs text-muted-foreground">Cambiar entre Modo Cliente y Freelancer</p>
        </Link>
        <Link href="/admin" className="rounded-lg border p-4 hover:bg-muted/40">
          <h2 className="font-semibold">Panel Administración</h2>
          <p className="text-xs text-muted-foreground">Conciliación QR Bolivia y Disputas</p>
        </Link>
        {!data.user && (
          <Link href="/login" className="rounded-lg border p-4 hover:bg-muted/40">
            <h2 className="font-semibold">Iniciar Sesión / Registro</h2>
            <p className="text-xs text-muted-foreground">Acceder con Supabase Auth</p>
          </Link>
        )}
      </nav>
    </main>
  );
}
`,
  },
  {
    path: "src/app/(public)/projects/page.tsx",
    content: `import Link from "next/link";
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
            <Link key={p.id} href={\`/projects/\${p.id}\`} className="block rounded-lg border p-4 hover:bg-muted/30">
              <div className="flex items-center justify-between">
                <h2 className="font-semibold">{p.title}</h2>
                <span className="text-xs font-medium">
                  \${(p.budget_min_minor / 100).toFixed(0)} - \${(p.budget_max_minor / 100).toFixed(0)} USD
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
`,
  },
  {
    path: "src/app/(public)/projects/[id]/page.tsx",
    content: `import { notFound } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { SubmitProposalForm } from "@/components/proposals/SubmitProposalForm";

export default async function ProjectDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createServerSupabaseClient();
  const { data: userData } = await supabase.auth.getUser();

  const { data: project } = await supabase
    .from("projects")
    .select("id, title, description, modality, budget_min_minor, budget_max_minor, client_profile_id, status")
    .eq("id", id)
    .single();

  if (!project) notFound();

  const isOwner = userData.user?.id === project.client_profile_id;

  return (
    <main className="mx-auto max-w-3xl space-y-6 px-4 py-10">
      <div className="space-y-2 rounded-lg border p-6">
        <h1 className="text-2xl font-bold">{project.title}</h1>
        <p className="text-xs text-muted-foreground">
          Modalidad: {project.modality} · Presupuesto: \${(project.budget_min_minor / 100).toFixed(0)} - \${(project.budget_max_minor / 100).toFixed(0)} USD
        </p>
        <p className="pt-2 text-sm whitespace-pre-wrap">{project.description}</p>
      </div>

      {userData.user && !isOwner && project.status === "published" && (
        <section className="rounded-lg border p-6">
          <h2 className="mb-4 text-lg font-semibold">Enviar Propuesta</h2>
          <SubmitProposalForm projectId={project.id} modality={project.modality} />
        </section>
      )}
    </main>
  );
}
`,
  },
  {
    path: "src/app/(dashboard)/projects/new/page.tsx",
    content: `import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { CreateProjectForm } from "@/components/projects/CreateProjectForm";

export default async function NewProjectPage() {
  const supabase = await createServerSupabaseClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect("/login");

  const [{ data: categories }, { data: skills }] = await Promise.all([
    supabase.from("categories").select("id, name").eq("is_active", true).order("id"),
    supabase.from("skills").select("id, name").order("name"),
  ]);

  return (
    <main className="mx-auto max-w-2xl space-y-6 px-4 py-10">
      <h1 className="text-2xl font-bold">Publicar Nuevo Requerimiento</h1>
      <CreateProjectForm categories={categories ?? []} skills={skills ?? []} />
    </main>
  );
}
`,
  },
  {
    path: "src/app/(dashboard)/settings/context/page.tsx",
    content: `import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { RoleContextSwitcher } from "@/components/auth/RoleContextSwitcher";

export default async function SettingsContextPage() {
  const supabase = await createServerSupabaseClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect("/login");

  const { data: profile } = await supabase
    .from("profiles")
    .select("full_name, active_role, can_act_as_freelancer, country_code")
    .eq("id", userData.user.id)
    .single();

  if (!profile) redirect("/login");

  return (
    <main className="mx-auto max-w-2xl space-y-6 px-4 py-10">
      <h1 className="text-2xl font-bold">Contexto de Cuenta e Identidad Dual</h1>
      <div className="space-y-3 rounded-lg border p-6">
        <p className="text-sm">
          Usuario: <strong>{profile.full_name}</strong> ({profile.country_code})
        </p>
        <RoleContextSwitcher
          activeRole={profile.active_role}
          canActAsFreelancer={profile.can_act_as_freelancer}
        />
      </div>
    </main>
  );
}
`,
  },
  {
    path: "src/app/(dashboard)/contracts/[id]/page.tsx",
    content: `import { notFound, redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { MilestoneActionsCard } from "@/components/contracts/MilestoneActionsCard";
import { ReviewForm } from "@/components/reviews/ReviewForm";

export default async function ContractDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createServerSupabaseClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect("/login");

  const { data: contract } = await supabase
    .from("contracts")
    .select("id, status, gross_amount_minor, freelancer_id, client_profile_id")
    .eq("id", id)
    .single();

  if (!contract) notFound();

  const { data: milestones } = await supabase
    .from("milestones")
    .select("id, position, title, amount_minor, status")
    .eq("contract_id", contract.id)
    .order("position", { ascending: true });

  const viewerRole = contract.freelancer_id === userData.user.id ? "freelancer" : "client";

  return (
    <main className="mx-auto max-w-3xl space-y-6 px-4 py-10">
      <div className="rounded-lg border p-6">
        <h1 className="text-2xl font-bold">Contrato</h1>
        <p className="text-sm text-muted-foreground">
          Estado: <strong>{contract.status}</strong> · Total: \${(contract.gross_amount_minor / 100).toFixed(2)} USD
        </p>
      </div>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Hitos</h2>
        {(milestones ?? []).map((m) => (
          <MilestoneActionsCard
            key={m.id}
            milestone={{
              id: m.id,
              position: m.position,
              title: m.title,
              amountMinor: m.amount_minor,
              status: m.status,
            }}
            viewerRole={viewerRole}
          />
        ))}
      </section>

      {contract.status === "completed" && (
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">Calificar Experiencia</h2>
          <ReviewForm contractId={contract.id} />
        </section>
      )}
    </main>
  );
}
`,
  },
  {
    path: "src/app/(dashboard)/admin/page.tsx",
    content: `import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export default async function AdminPage() {
  const supabase = await createServerSupabaseClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect("/login");

  const { data: profile } = await supabase
    .from("profiles")
    .select("is_admin")
    .eq("id", userData.user.id)
    .single();

  if (!profile?.is_admin) {
    return (
      <main className="mx-auto max-w-2xl px-4 py-12">
        <p className="rounded border p-4 text-sm text-red-600">
          Acceso restringido: se requiere rol de administrador.
        </p>
      </main>
    );
  }

  const { data: pendingTxs } = await supabase
    .from("payment_transactions")
    .select("id, provider, provider_tx_ref, amount_minor, local_amount_minor, local_currency_code, created_at")
    .eq("status", "pending_verification")
    .order("created_at", { ascending: true })
    .limit(50);

  return (
    <main className="mx-auto max-w-4xl space-y-6 px-4 py-10">
      <h1 className="text-2xl font-bold">Panel Admin — Conciliación QR Bolivia</h1>
      {!pendingTxs || pendingTxs.length === 0 ? (
        <p className="rounded border p-4 text-sm text-muted-foreground">
          Sin transacciones pendientes por verificar.
        </p>
      ) : (
        <div className="space-y-3">
          {pendingTxs.map((tx) => (
            <div key={tx.id} className="flex items-center justify-between rounded border p-4 text-sm">
              <div>
                <p className="font-medium">{tx.provider_tx_ref} ({tx.provider})</p>
                <p className="text-xs text-muted-foreground">
                  \${(tx.amount_minor / 100).toFixed(2)} USD
                  {tx.local_amount_minor ? \` · \${(tx.local_amount_minor / 100).toFixed(2)} \${tx.local_currency_code}\` : ""}
                </p>
              </div>
              <span className="rounded bg-amber-100 px-2 py-1 text-xs text-amber-800">Pendiente</span>
            </div>
          ))}
        </div>
      )}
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
  console.log(`✔ Creado: ${file.path}`);
}

console.log(`\nTotal de páginas y componentes creados: ${files.length}`);