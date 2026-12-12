"use client";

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
      .split("\n")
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
          defaultValue={(initialData?.portfolio_urls ?? []).join("\n")}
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
