import Link from "next/link";
import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function ContractsListPage() {
  const supabase = await createServerSupabaseClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect("/login");

  const { data: contracts } = await supabase
    .from("contracts")
    .select("id, status, gross_amount_minor, freelancer_id, created_at, projects(title)")
    .order("created_at", { ascending: false })
    .limit(50);

  return (
    <main className="mx-auto max-w-4xl space-y-6 px-4 py-10">
      <h1 className="text-2xl font-bold">Mis Contratos</h1>

      {!contracts || contracts.length === 0 ? (
        <p className="rounded-lg border p-6 text-sm text-muted-foreground">
          Aún no tienes contratos activos o completados.
        </p>
      ) : (
        <div className="space-y-3">
          {contracts.map((c) => {
            const proj = Array.isArray(c.projects) ? c.projects[0] : c.projects;
            const roleLabel = c.freelancer_id === userData.user.id ? "Freelancer" : "Cliente";
            return (
              <Link
                key={c.id}
                href={`/contracts/${c.id}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-4 hover:bg-muted/20"
              >
                <div>
                  <p className="font-semibold">{proj?.title ?? "Contrato"}</p>
                  <p className="text-xs text-muted-foreground">
                    Rol: {roleLabel} · Estado: {c.status}
                  </p>
                </div>
                <span className="rounded bg-muted px-2.5 py-1 text-xs font-semibold">
                  ${(c.gross_amount_minor / 100).toFixed(2)} USD
                </span>
              </Link>
            );
          })}
        </div>
      )}
    </main>
  );
}
