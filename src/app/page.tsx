import Link from 'next/link';
import { createServerSupabaseClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const supabase = await createServerSupabaseClient();
  const { data } = await supabase.auth.getUser();

  return (
    <main className="mx-auto max-w-4xl space-y-6 px-4 py-12">
      <h1 className="text-3xl font-bold">
        Marketplace Freelance Latinoamérica
      </h1>
      <p className="text-sm text-muted-foreground">
        {data.user
          ? `Sesión activa: ${data.user.email}`
          : 'No has iniciado sesión.'}
      </p>

      <nav className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Link
          href="/projects"
          className="rounded-lg border p-4 hover:bg-muted/40"
        >
          <h2 className="font-semibold">Explorar Requerimientos</h2>
          <p className="text-xs text-muted-foreground">
            Proyectos publicados en USD
          </p>
        </Link>
        <Link
          href="/projects/new"
          className="rounded-lg border p-4 hover:bg-muted/40"
        >
          <h2 className="font-semibold">Publicar Requerimiento</h2>
          <p className="text-xs text-muted-foreground">
            Precio fijo (1 hito) o por hitos
          </p>
        </Link>
        <Link
          href="/settings/context"
          className="rounded-lg border p-4 hover:bg-muted/40"
        >
          <h2 className="font-semibold">Identidad Dual y Empresas</h2>
          <p className="text-xs text-muted-foreground">
            Cambiar entre Modo Cliente y Freelancer
          </p>
        </Link>
        <Link href="/admin" className="rounded-lg border p-4 hover:bg-muted/40">
          <h2 className="font-semibold">Panel Administración</h2>
          <p className="text-xs text-muted-foreground">
            Conciliación QR Bolivia y Disputas
          </p>
        </Link>
        {!data.user && (
          <Link
            href="/login"
            className="rounded-lg border p-4 hover:bg-muted/40"
          >
            <h2 className="font-semibold">Iniciar Sesión / Registro</h2>
            <p className="text-xs text-muted-foreground">
              Acceder con Supabase Auth
            </p>
          </Link>
        )}
      </nav>
    </main>
  );
}
