#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const files = [
  {
    path: "src/components/layout/Navbar.tsx",
    content: `"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";

export function Navbar() {
  const router = useRouter();
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    const supabase = createBrowserSupabaseClient();
    supabase.auth.getUser().then(({ data }) => {
      setUserEmail(data.user?.email ?? null);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      setUserEmail(session?.user?.email ?? null);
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
    setUserEmail(null);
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
            <Link href="/projects/new" className="hover:text-foreground">
              Publicar
            </Link>
            <Link href="/settings/context" className="hover:text-foreground">
              Perfil y Empresas
            </Link>
            <Link href="/admin" className="hover:text-foreground">
              Admin
            </Link>
          </nav>
        </div>

        <div className="flex items-center gap-3">
          {userEmail ? (
            <>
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
  },
  {
    path: "src/app/layout.tsx",
    content: `import type { Metadata } from "next";
import "./globals.css";
import { Navbar } from "@/components/layout/Navbar";

export const metadata: Metadata = {
  title: "Marketplace Freelance Latam",
  description: "Plataforma de contratación por hitos y precio fijo en Latinoamérica",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="es">
      <body className="min-h-screen bg-background text-foreground antialiased">
        <Navbar />
        {children}
      </body>
    </html>
  );
}
`,
  },
  {
    path: "src/components/auth/FreelancerProfileForm.tsx",
    content: `"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { upsertFreelancerProfileAction } from "@/modules/auth-profiles/actions";

interface FreelancerProfileFormProps {
  initialData?: {
    headline: string;
    bio: string;
    hourly_ref_minor: number | null;
    availability_status: "available" | "busy" | "unavailable";
    portfolio_urls: string[];
  } | null;
}

export function FreelancerProfileForm({ initialData }: FreelancerProfileFormProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isPending) return;

    setErrorMsg(null);
    setSuccessMsg(null);
    setFieldErrors({});

    const form = new FormData(e.currentTarget);
    const hourlyUsdRaw = String(form.get("hourlyRefUsd") ?? "").trim();
    const portfolioRaw = String(form.get("portfolioUrls") ?? "")
      .split("\\n")
      .map((u) => u.trim())
      .filter(Boolean);

    const payload = {
      headline: String(form.get("headline") ?? ""),
      bio: String(form.get("bio") ?? ""),
      hourlyRefMinor: hourlyUsdRaw ? Math.round(Number(hourlyUsdRaw) * 100) : null,
      availabilityStatus: String(form.get("availabilityStatus") ?? "available") as
        | "available"
        | "busy"
        | "unavailable",
      portfolioUrls: portfolioRaw,
    };

    startTransition(async () => {
      try {
        const res = await upsertFreelancerProfileAction(payload);
        if (!res.ok) {
          setErrorMsg(res.error.message);
          if (res.error.fieldErrors) setFieldErrors(res.error.fieldErrors);
        } else {
          setSuccessMsg("Perfil profesional guardado. Ya puedes activar el Modo Freelancer.");
          router.refresh();
        }
      } catch {
        setErrorMsg("Error de red al guardar tu perfil profesional.");
      }
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <label className="block text-sm font-medium">Titular profesional</label>
        <input
          name="headline"
          defaultValue={initialData?.headline ?? ""}
          placeholder="Ej. Desarrollador Full-Stack Next.js & PostgreSQL"
          required
          className="mt-1 w-full rounded-md border px-3 py-2 text-sm"
        />
        {fieldErrors.headline && <p className="text-xs text-red-600">{fieldErrors.headline[0]}</p>}
      </div>

      <div>
        <label className="block text-sm font-medium">Biografía y experiencia</label>
        <textarea
          name="bio"
          rows={4}
          defaultValue={initialData?.bio ?? ""}
          placeholder="Describe tus proyectos, especialidad y resultados (mín. 30 caracteres)..."
          required
          className="mt-1 w-full rounded-md border px-3 py-2 text-sm"
        />
        {fieldErrors.bio && <p className="text-xs text-red-600">{fieldErrors.bio[0]}</p>}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className="block text-sm font-medium">Tarifa referencial (USD/hora, opcional)</label>
          <input
            name="hourlyRefUsd"
            type="number"
            min="0"
            step="0.5"
            defaultValue={
              initialData?.hourly_ref_minor != null
                ? (initialData.hourly_ref_minor / 100).toString()
                : ""
            }
            className="mt-1 w-full rounded-md border px-3 py-2 text-sm"
          />
        </div>

        <div>
          <label className="block text-sm font-medium">Disponibilidad</label>
          <select
            name="availabilityStatus"
            defaultValue={initialData?.availability_status ?? "available"}
            className="mt-1 w-full rounded-md border px-3 py-2 text-sm"
          >
            <option value="available">Disponible</option>
            <option value="busy">Ocupado parcialmente</option>
            <option value="unavailable">No disponible</option>
          </select>
        </div>
      </div>

      <div>
        <label className="block text-sm font-medium">Enlaces de portafolio (uno por línea, máx. 5)</label>
        <textarea
          name="portfolioUrls"
          rows={2}
          defaultValue={(initialData?.portfolio_urls ?? []).join("\\n")}
          placeholder="https://github.com/tu-usuario"
          className="mt-1 w-full rounded-md border px-3 py-2 text-sm"
        />
        {fieldErrors.portfolioUrls && (
          <p className="text-xs text-red-600">{fieldErrors.portfolioUrls[0]}</p>
        )}
      </div>

      {errorMsg && <p role="alert" className="text-xs text-red-600">{errorMsg}</p>}
      {successMsg && <p className="text-xs text-emerald-700">{successMsg}</p>}

      <button
        type="submit"
        disabled={isPending}
        className="rounded-md bg-foreground px-4 py-2 text-sm font-medium text-background disabled:opacity-50"
      >
        {isPending ? "Guardando..." : "Guardar Perfil Freelancer"}
      </button>
    </form>
  );
}
`,
  },
  {
    path: "src/components/auth/OrganizationForm.tsx",
    content: `"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createOrganizationAction } from "@/modules/auth-profiles/actions";

export function OrganizationForm() {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isPending) return;

    setErrorMsg(null);
    setSuccessMsg(null);
    setFieldErrors({});

    const formEl = e.currentTarget;
    const form = new FormData(formEl);

    const payload = {
      legalName: String(form.get("legalName") ?? ""),
      tradeName: String(form.get("tradeName") ?? ""),
      taxId: String(form.get("taxId") ?? ""),
      taxIdType: String(form.get("taxIdType") ?? "NIT"),
      countryCode: String(form.get("countryCode") ?? "BO"),
      billingEmail: String(form.get("billingEmail") ?? ""),
    };

    startTransition(async () => {
      try {
        const res = await createOrganizationAction(payload);
        if (!res.ok) {
          setErrorMsg(res.error.message);
          if (res.error.fieldErrors) setFieldErrors(res.error.fieldErrors);
        } else {
          setSuccessMsg("Cuenta de empresa registrada correctamente.");
          formEl.reset();
          router.refresh();
        }
      } catch {
        setErrorMsg("Error de red al registrar la empresa.");
      }
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className="block text-sm font-medium">Razón social</label>
          <input name="legalName" required className="mt-1 w-full rounded-md border px-3 py-2 text-sm" />
          {fieldErrors.legalName && <p className="text-xs text-red-600">{fieldErrors.legalName[0]}</p>}
        </div>
        <div>
          <label className="block text-sm font-medium">Nombre comercial (opcional)</label>
          <input name="tradeName" className="mt-1 w-full rounded-md border px-3 py-2 text-sm" />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div>
          <label className="block text-sm font-medium">Tipo ID fiscal</label>
          <select name="taxIdType" defaultValue="NIT" className="mt-1 w-full rounded-md border px-3 py-2 text-sm">
            <option value="NIT">NIT (BO/CO/GT)</option>
            <option value="RUC">RUC (PE/EC/PY)</option>
            <option value="RUT">RUT (CL/UY)</option>
            <option value="RFC">RFC (MX)</option>
            <option value="CUIT">CUIT (AR)</option>
            <option value="OTRO">OTRO</option>
          </select>
        </div>
        <div>
          <label className="block text-sm font-medium">Número fiscal</label>
          <input name="taxId" required className="mt-1 w-full rounded-md border px-3 py-2 text-sm" />
          {fieldErrors.taxId && <p className="text-xs text-red-600">{fieldErrors.taxId[0]}</p>}
        </div>
        <div>
          <label className="block text-sm font-medium">País (ISO 2)</label>
          <input name="countryCode" defaultValue="BO" maxLength={2} required className="mt-1 w-full rounded-md border px-3 py-2 text-sm uppercase" />
        </div>
      </div>

      <div>
        <label className="block text-sm font-medium">Correo de facturación</label>
        <input name="billingEmail" type="email" required className="mt-1 w-full rounded-md border px-3 py-2 text-sm" />
        {fieldErrors.billingEmail && <p className="text-xs text-red-600">{fieldErrors.billingEmail[0]}</p>}
      </div>

      {errorMsg && <p role="alert" className="text-xs text-red-600">{errorMsg}</p>}
      {successMsg && <p className="text-xs text-emerald-700">{successMsg}</p>}

      <button
        type="submit"
        disabled={isPending}
        className="rounded-md bg-foreground px-4 py-2 text-sm font-medium text-background disabled:opacity-50"
      >
        {isPending ? "Registrando..." : "Crear Cuenta de Empresa"}
      </button>
    </form>
  );
}
`,
  },
  {
    path: "src/app/(dashboard)/settings/context/page.tsx",
    content: `import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { RoleContextSwitcher } from "@/components/auth/RoleContextSwitcher";
import { FreelancerProfileForm } from "@/components/auth/FreelancerProfileForm";
import { OrganizationForm } from "@/components/auth/OrganizationForm";

export const dynamic = "force-dynamic";

export default async function SettingsContextPage() {
  const supabase = await createServerSupabaseClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect("/login");

  const [{ data: profile }, { data: freelancerProfile }, { data: memberships }] =
    await Promise.all([
      supabase
        .from("profiles")
        .select("full_name, active_role, can_act_as_freelancer, country_code")
        .eq("id", userData.user.id)
        .single(),
      supabase
        .from("freelancer_profiles")
        .select("headline, bio, hourly_ref_minor, availability_status, portfolio_urls")
        .eq("profile_id", userData.user.id)
        .maybeSingle(),
      supabase
        .from("organization_members")
        .select("role, organizations (id, legal_name, trade_name, tax_id, tax_id_type, country_code)")
        .eq("profile_id", userData.user.id),
    ]);

  if (!profile) redirect("/login");

  return (
    <main className="mx-auto max-w-3xl space-y-8 px-4 py-10">
      <h1 className="text-2xl font-bold">Identidad Dual y Cuentas de Empresa</h1>

      <section className="space-y-3 rounded-lg border p-6">
        <h2 className="text-base font-semibold">Contexto Activo</h2>
        <p className="text-sm text-muted-foreground">
          Usuario: <strong className="text-foreground">{profile.full_name}</strong> ({profile.country_code})
        </p>
        <RoleContextSwitcher
          activeRole={profile.active_role}
          canActAsFreelancer={profile.can_act_as_freelancer}
        />
      </section>

      <section className="space-y-4 rounded-lg border p-6">
        <h2 className="text-base font-semibold">Perfil Profesional (Freelancer)</h2>
        <FreelancerProfileForm initialData={freelancerProfile} />
      </section>

      <section className="space-y-4 rounded-lg border p-6">
        <h2 className="text-base font-semibold">Mis Cuentas de Empresa</h2>
        {!memberships || memberships.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Aún no perteneces a ninguna cuenta de empresa. Registra una abajo para contratar bajo razón social.
          </p>
        ) : (
          <ul className="space-y-2">
            {memberships.map((m, idx) => {
              const org = Array.isArray(m.organizations) ? m.organizations[0] : m.organizations;
              if (!org) return null;
              return (
                <li key={org.id ?? idx} className="flex items-center justify-between rounded border p-3 text-sm">
                  <div>
                    <p className="font-medium">{org.legal_name}</p>
                    <p className="text-xs text-muted-foreground">
                      {org.tax_id_type}: {org.tax_id} · {org.country_code}
                    </p>
                  </div>
                  <span className="rounded bg-muted px-2 py-0.5 text-xs">{m.role}</span>
                </li>
              );
            })}
          </ul>
        )}
        <div className="pt-2">
          <OrganizationForm />
        </div>
      </section>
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

console.log(`\n[MOD-01 UI] Total de archivos escritos: ${files.length}`);