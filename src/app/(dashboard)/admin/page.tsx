import { redirect } from "next/navigation";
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
                  ${(tx.amount_minor / 100).toFixed(2)} USD
                  {tx.local_amount_minor ? ` · ${(tx.local_amount_minor / 100).toFixed(2)} ${tx.local_currency_code}` : ""}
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
