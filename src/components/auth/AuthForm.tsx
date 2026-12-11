"use client";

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
          className={`flex-1 rounded py-1.5 text-sm font-medium ${mode === "login" ? "bg-foreground text-background" : "border"}`}
        >
          Iniciar sesión
        </button>
        <button
          type="button"
          onClick={() => setMode("signup")}
          className={`flex-1 rounded py-1.5 text-sm font-medium ${mode === "signup" ? "bg-foreground text-background" : "border"}`}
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
