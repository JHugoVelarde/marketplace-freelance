#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const files = [
  {
    path: "src/components/contracts/ContractRealtimeSync.tsx",
    content: `"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";

export function ContractRealtimeSync({ contractId }: { contractId: string }) {
  const router = useRouter();

  useEffect(() => {
    const supabase = createBrowserSupabaseClient();
    let channel: RealtimeChannel | null = null;
    let active = true;

    async function subscribe() {
      const { data } = await supabase.auth.getSession();
      if (data.session?.access_token) {
        supabase.realtime.setAuth(data.session.access_token);
      }
      if (!active) return;

      channel = supabase
        .channel(\`contract-sync:\${contractId}\`)
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "milestones",
            filter: \`contract_id=eq.\${contractId}\`,
          },
          () => {
            router.refresh();
          }
        )
        .on(
          "postgres_changes",
          {
            event: "UPDATE",
            schema: "public",
            table: "contracts",
            filter: \`id=eq.\${contractId}\`,
          },
          () => {
            router.refresh();
          }
        )
        .subscribe();
    }

    subscribe();

    return () => {
      active = false;
      if (channel) supabase.removeChannel(channel);
    };
  }, [contractId, router]);

  return null;
}
`,
  },
  {
    path: "src/components/notifications/NotificationBell.tsx",
    content: `"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";

interface NotificationItem {
  id: string;
  title: string;
  body: string;
  entity_type: string;
  entity_id: string;
  read_at: string | null;
  created_at: string;
}

function getNotificationHref(n: NotificationItem) {
  if (n.entity_type === "project") return \`/projects/\${n.entity_id}/proposals\`;
  if (n.entity_type === "contract") return \`/contracts/\${n.entity_id}\`;
  return "/projects";
}

export function NotificationBell({ userId }: { userId: string }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationItem[]>([]);

  useEffect(() => {
    const supabase = createBrowserSupabaseClient();
    let channel: RealtimeChannel | null = null;
    let active = true;

    async function init() {
      const { data: sessionData } = await supabase.auth.getSession();
      if (sessionData.session?.access_token) {
        supabase.realtime.setAuth(sessionData.session.access_token);
      }

      const { data } = await supabase
        .from("notifications")
        .select("id, title, body, entity_type, entity_id, read_at, created_at")
        .eq("recipient_id", userId)
        .order("created_at", { ascending: false })
        .limit(10);

      if (active && data) setItems(data);
      if (!active) return;

      channel = supabase
        .channel(\`notif:\${userId}\`)
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "notifications",
            filter: \`recipient_id=eq.\${userId}\`,
          },
          (payload) => {
            const incoming = payload.new as NotificationItem;
            setItems((prev) =>
              prev.some((x) => x.id === incoming.id) ? prev : [incoming, ...prev].slice(0, 10)
            );
          }
        )
        .on(
          "postgres_changes",
          {
            event: "UPDATE",
            schema: "public",
            table: "notifications",
            filter: \`recipient_id=eq.\${userId}\`,
          },
          (payload) => {
            const updated = payload.new as NotificationItem;
            setItems((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
          }
        )
        .subscribe();
    }

    init();

    return () => {
      active = false;
      if (channel) supabase.removeChannel(channel);
    };
  }, [userId]);

  // Refresca el estado de leídas al navegar a un contrato o bandeja de propuestas
  useEffect(() => {
    const supabase = createBrowserSupabaseClient();
    supabase
      .from("notifications")
      .select("id, title, body, entity_type, entity_id, read_at, created_at")
      .eq("recipient_id", userId)
      .order("created_at", { ascending: false })
      .limit(10)
      .then(({ data }) => {
        if (data) setItems(data);
      });
  }, [pathname, userId]);

  const unreadCount = items.filter((n) => !n.read_at).length;

  const markAsRead = async (id: string) => {
    const supabase = createBrowserSupabaseClient();
    const now = new Date().toISOString();
    setItems((prev) => prev.map((n) => (n.id === id ? { ...n, read_at: now } : n)));
    await supabase.from("notifications").update({ read_at: now }).eq("id", id);
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="relative rounded border px-2.5 py-1 text-xs font-medium hover:bg-muted"
      >
        Alertas
        {unreadCount > 0 && (
          <span className="ml-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white">
            {unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 z-50 mt-2 w-80 rounded-lg border bg-background p-3 shadow-lg">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold">Notificaciones</span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-xs text-muted-foreground hover:text-foreground"
            >
              Cerrar
            </button>
          </div>

          {items.length === 0 ? (
            <p className="py-4 text-center text-xs text-muted-foreground">
              Sin notificaciones nuevas.
            </p>
          ) : (
            <ul className="max-h-72 space-y-2 overflow-y-auto">
              {items.map((n) => (
                <li key={n.id}>
                  <Link
                    href={getNotificationHref(n)}
                    onClick={() => {
                      if (!n.read_at) markAsRead(n.id);
                      setOpen(false);
                    }}
                    className={\`block rounded border p-2 text-xs hover:bg-muted/50 \${
                      !n.read_at ? "border-foreground/30 bg-muted/30" : ""
                    }\`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">{n.title}</span>
                      {!n.read_at && (
                        <span className="h-2 w-2 rounded-full bg-red-600" />
                      )}
                    </div>
                    <p className="mt-0.5 text-muted-foreground">{n.body}</p>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
`,
  },
  {
    path: "src/app/(dashboard)/contracts/[id]/page.tsx",
    content: `import { notFound, redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  MilestoneActionsCard,
  type PendingFundingTx,
} from "@/components/contracts/MilestoneActionsCard";
import { ContractRealtimeSync } from "@/components/contracts/ContractRealtimeSync";
import {
  ConversationThread,
  type ThreadMessage,
} from "@/components/messaging/ConversationThread";
import { ReviewForm } from "@/components/reviews/ReviewForm";

export const dynamic = "force-dynamic";

export default async function ContractDetailPage({
  params,
}: {
  params: { id: string };
}) {
  const supabase = await createServerSupabaseClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect("/login");

  const { data: contract } = await supabase
    .from("contracts")
    .select("id, status, gross_amount_minor, freelancer_id, client_profile_id, organization_id")
    .eq("id", params.id)
    .single();

  if (!contract) notFound();

  // Marcar como leídas automáticamente las notificaciones de este contrato al entrar
  await supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("recipient_id", userData.user.id)
    .eq("entity_id", contract.id)
    .is("read_at", null);

  const [{ data: milestones }, { data: pendingTxs }, { data: conv }, { data: reviews }] =
    await Promise.all([
      supabase
        .from("milestones")
        .select("id, position, title, description, amount_minor, status, deliverable_notes, deliverable_paths")
        .eq("contract_id", contract.id)
        .order("position", { ascending: true }),
      supabase
        .from("payment_transactions")
        .select("id, milestone_id, provider, provider_tx_ref, local_amount_minor, local_currency_code, proof_storage_path, status")
        .eq("contract_id", contract.id)
        .eq("status", "pending_verification"),
      supabase
        .from("conversations")
        .select("id, messages(id, sender_id, body, has_blocked_contact_info, created_at)")
        .eq("contract_id", contract.id)
        .maybeSingle(),
      supabase
        .from("reviews")
        .select("id, reviewer_id, reviewee_id, rating, comment, is_published, published_at, created_at")
        .eq("contract_id", contract.id),
    ]);

  const txByMilestone = new Map<string, PendingFundingTx>();
  for (const tx of pendingTxs ?? []) {
    if (tx.milestone_id) txByMilestone.set(tx.milestone_id, tx);
  }

  const rawMsgs = (conv?.messages ?? []) as ThreadMessage[];
  const sortedMessages = [...rawMsgs].sort(
    (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
  );

  const myReview = (reviews ?? []).find((r) => r.reviewer_id === userData.user.id);
  const counterpartReview = (reviews ?? []).find(
    (r) => r.reviewer_id !== userData.user.id && r.is_published
  );

  const viewerRole = contract.freelancer_id === userData.user.id ? "freelancer" : "client";
  const isContractActive = contract.status === "active" || contract.status === "completed";

  return (
    <main className="mx-auto max-w-4xl space-y-6 px-4 py-10">
      <ContractRealtimeSync contractId={contract.id} />

      <div className="rounded-lg border p-6">
        <h1 className="text-2xl font-bold">Detalle de Contrato</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Estado: <strong className="text-foreground">{contract.status}</strong> · Total:{" "}
          <strong className="text-foreground">
            \${(contract.gross_amount_minor / 100).toFixed(2)} USD
          </strong>{" "}
          · Tu rol: {viewerRole === "freelancer" ? "Freelancer" : "Cliente"}
        </p>
      </div>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Hitos y Entregables</h2>
        {(milestones ?? []).map((m) => (
          <MilestoneActionsCard
            key={m.id}
            contractId={contract.id}
            milestone={{
              id: m.id,
              position: m.position,
              title: m.title,
              description: m.description,
              amountMinor: m.amount_minor,
              status: m.status,
              deliverableNotes: m.deliverable_notes,
              deliverablePaths: m.deliverable_paths ?? [],
            }}
            pendingTx={txByMilestone.get(m.id) ?? null}
            viewerRole={viewerRole}
          />
        ))}
      </section>

      {conv?.id && (
        <section>
          <ConversationThread
            conversationId={conv.id}
            currentUserId={userData.user.id}
            messages={sortedMessages}
            isContractActive={isContractActive}
          />
        </section>
      )}

      {contract.status === "completed" && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">Reseñas del Contrato</h2>

          {!myReview ? (
            <ReviewForm contractId={contract.id} />
          ) : (
            <div className="rounded-lg border p-4 text-sm">
              <div className="flex items-center justify-between">
                <span className="font-semibold">Tu reseña enviada</span>
                <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">
                  {myReview.rating} ★ · {myReview.is_published ? "Publicada" : "Pendiente de contraparte (doble ciego)"}
                </span>
              </div>
              <p className="mt-2 whitespace-pre-wrap text-muted-foreground">{myReview.comment}</p>
            </div>
          )}

          {counterpartReview && (
            <div className="rounded-lg border bg-muted/20 p-4 text-sm">
              <div className="flex items-center justify-between">
                <span className="font-semibold">Reseña recibida</span>
                <span className="rounded bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-900">
                  {counterpartReview.rating} ★
                </span>
              </div>
              <p className="mt-2 whitespace-pre-wrap text-muted-foreground">
                {counterpartReview.comment}
              </p>
            </div>
          )}
        </section>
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
  console.log(`✔ Creado/Actualizado: ${file.path}`);
}

// Forzar descarga directa (Content-Disposition: attachment) en getSignedDownloadUrlAction
const actionsPath = path.resolve(process.cwd(), "src/modules/contracts-milestones/actions.ts");
if (fs.existsSync(actionsPath)) {
  const original = fs.readFileSync(actionsPath, "utf8");
  const updated = original.replace(
    ".createSignedUrl(parsed.data.storagePath, 900);",
    ".createSignedUrl(parsed.data.storagePath, 900, { download: true });"
  );
  if (updated !== original) {
    fs.writeFileSync(actionsPath, updated, "utf8");
    console.log("✔ Actualizado: src/modules/contracts-milestones/actions.ts (descarga forzada)");
  }
}

console.log("\\n[MOD-04 Polish] Mejoras aplicadas correctamente.");