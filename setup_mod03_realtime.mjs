#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const files = [
  {
    path: "src/modules/proposals/service.ts",
    content: `import type { SupabaseClient } from "@supabase/supabase-js";
import type { z } from "zod";
import { DomainError } from "@/lib/errors";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { requireAuthenticatedUser } from "@/modules/auth-profiles/service";
import { notifyEvent } from "@/modules/notifications/service";
import type { acceptProposalSchema, submitProposalSchema } from "./schemas";

export async function submitProposal(
  supabase: SupabaseClient,
  input: z.infer<typeof submitProposalSchema>
) {
  const user = await requireAuthenticatedUser(supabase);

  const { data: project, error: projErr } = await supabase
    .from("projects")
    .select("id, title, status, modality, client_profile_id, organization_id, created_by_profile_id")
    .eq("id", input.projectId)
    .single();

  if (projErr || !project) {
    throw new DomainError("NOT_FOUND", "Proyecto no encontrado.");
  }
  if (!["published", "in_negotiation"].includes(project.status)) {
    throw new DomainError("CONFLICT_STATE", "Este proyecto ya no recibe propuestas.");
  }
  if (project.modality === "fixed_price" && input.milestones.length !== 1) {
    throw new DomainError(
      "VALIDATION_ERROR",
      "Los proyectos de precio fijo deben enviarse con exactamente 1 hito por el 100%."
    );
  }
  if (project.client_profile_id === user.id) {
    throw new DomainError("FORBIDDEN", "No puedes enviar una propuesta a tu propio proyecto.");
  }

  const totalMinor = input.milestones.reduce((acc, m) => acc + m.amountMinor, 0);

  const { data: proposal, error: insertErr } = await supabase
    .from("proposals")
    .insert({
      project_id: input.projectId,
      freelancer_id: user.id,
      cover_letter: input.coverLetter,
      proposed_total_minor: totalMinor,
      currency_code: "USD",
      estimated_days: input.estimatedDays,
      status: "submitted",
    })
    .select("id")
    .single();

  if (insertErr || !proposal) {
    throw new DomainError("CONFLICT_STATE", "Ya enviaste una propuesta a este proyecto o no tienes perfil freelancer.");
  }

  const milestoneRows = input.milestones.map((m, idx) => ({
    proposal_id: proposal.id,
    position: idx + 1,
    title: m.title,
    description: m.description,
    amount_minor: m.amountMinor,
    due_days: m.dueDays,
  }));

  const { error: msErr } = await supabase.from("proposal_milestones").insert(milestoneRows);
  if (msErr) {
    throw new DomainError("INTERNAL_ERROR", "Error al guardar los hitos de la propuesta.");
  }

  await supabase.from("conversations").insert({ proposal_id: proposal.id });

  // Notificación in-app en tiempo real al cliente dueño del proyecto
  await notifyEvent({
    recipientId: project.created_by_profile_id,
    eventType: "new_proposal",
    title: "Nueva propuesta recibida",
    body: \`Recibiste una nueva propuesta en "\${project.title}" por \$\${(totalMinor / 100).toFixed(2)} USD.\`,
    entityType: "project",
    entityId: project.id,
  }).catch(() => undefined);

  return { proposalId: proposal.id as string, proposedTotalMinor: totalMinor };
}

export async function acceptProposal(
  supabase: SupabaseClient,
  input: z.infer<typeof acceptProposalSchema>
) {
  const user = await requireAuthenticatedUser(supabase);
  const adminClient = createAdminSupabaseClient();

  const { data: contractId, error } = await adminClient.rpc(
    "accept_proposal_create_contract",
    {
      p_proposal_id: input.proposalId,
      p_actor_id: user.id,
      p_client_fee_bps: 0,
      p_freelancer_fee_bps: 0,
    }
  );

  if (error || !contractId) {
    throw new DomainError("CONFLICT_STATE", error?.message ?? "No se pudo aceptar la propuesta.");
  }

  return { contractId: contractId as string };
}
`,
  },
  {
    path: "src/components/notifications/NotificationBell.tsx",
    content: `"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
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
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationItem[]>([]);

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

    const channel = supabase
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
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [userId]);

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
    path: "src/components/layout/Navbar.tsx",
    content: `"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { NotificationBell } from "@/components/notifications/NotificationBell";

export function Navbar() {
  const router = useRouter();
  const [userId, setUserId] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    const supabase = createBrowserSupabaseClient();
    supabase.auth.getUser().then(({ data }) => {
      setUserId(data.user?.id ?? null);
      setUserEmail(data.user?.email ?? null);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      setUserId(session?.user?.id ?? null);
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
    setUserId(null);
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
  },
  {
    path: "src/components/messaging/ConversationThread.tsx",
    content: `"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { sendMessageAction } from "@/modules/messaging/actions";

export interface ThreadMessage {
  id: string;
  sender_id: string;
  body: string;
  has_blocked_contact_info: boolean;
  created_at: string;
}

interface ConversationThreadProps {
  conversationId: string;
  currentUserId: string;
  messages: ThreadMessage[];
  isContractActive?: boolean;
}

export function ConversationThread({
  conversationId,
  currentUserId,
  messages: initialMessages,
  isContractActive = false,
}: ConversationThreadProps) {
  const [isPending, startTransition] = useTransition();
  const [messages, setMessages] = useState<ThreadMessage[]>(initialMessages);
  const [peerOnline, setPeerOnline] = useState(false);
  const [body, setBody] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [warningMsg, setWarningMsg] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setMessages(initialMessages);
  }, [initialMessages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  useEffect(() => {
    const supabase = createBrowserSupabaseClient();

    const channel = supabase
      .channel(\`conv:\${conversationId}\`, {
        config: { presence: { key: currentUserId } },
      })
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "messages",
          filter: \`conversation_id=eq.\${conversationId}\`,
        },
        (payload) => {
          const incoming = payload.new as ThreadMessage;
          setMessages((prev) =>
            prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming]
          );
        }
      )
      .on("presence", { event: "sync" }, () => {
        const state = channel.presenceState();
        const othersOnline = Object.keys(state).some((key) => key !== currentUserId);
        setPeerOnline(othersOnline);
      })
      .subscribe(async (status) => {
        if (status === "SUBSCRIBED") {
          await channel.track({ online_at: new Date().toISOString() });
        }
      });

    return () => {
      supabase.removeChannel(channel);
    };
  }, [conversationId, currentUserId]);

  const handleSend = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isPending || !body.trim()) return;

    setErrorMsg(null);
    setWarningMsg(null);
    const textToSend = body;

    startTransition(async () => {
      try {
        const res = await sendMessageAction({
          conversationId,
          body: textToSend,
          attachmentPaths: [],
        });

        if (!res.ok) {
          setErrorMsg(res.error.message);
        } else {
          setBody("");
          if (res.data.hasBlockedContactInfo) {
            setWarningMsg(
              "Detectamos datos de contacto externo. Por protección de pagos, correos, teléfonos y enlaces se ocultan hasta fondear el contrato."
            );
          }
        }
      } catch {
        setErrorMsg("Error de red al enviar el mensaje.");
      }
    });
  };

  return (
    <div className="space-y-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-semibold">Mensajería en Tiempo Real</h3>
          <span
            className={\`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium \${
              peerOnline
                ? "bg-emerald-100 text-emerald-800"
                : "bg-muted text-muted-foreground"
            }\`}
          >
            <span
              className={\`h-1.5 w-1.5 rounded-full \${
                peerOnline ? "bg-emerald-600" : "bg-slate-400"
              }\`}
            />
            {peerOnline ? "En línea" : "Desconectado"}
          </span>
        </div>

        <span className="text-xs text-muted-foreground">
          {isContractActive
            ? "Contrato fondeado (contacto habilitado)"
            : "Filtro anti-evasión activo"}
        </span>
      </div>

      <div className="max-h-72 space-y-2 overflow-y-auto rounded bg-muted/40 p-3">
        {messages.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            Aún no hay mensajes en esta conversación.
          </p>
        ) : (
          messages.map((m) => {
            const isMine = m.sender_id === currentUserId;
            return (
              <div
                key={m.id}
                className={\`flex flex-col \${isMine ? "items-end" : "items-start"}\`}
              >
                <div
                  className={\`max-w-[85%] rounded-lg px-3 py-2 text-xs \${
                    isMine
                      ? "bg-foreground text-background"
                      : "border bg-background text-foreground"
                  }\`}
                >
                  <p className="whitespace-pre-wrap">{m.body}</p>
                  {m.has_blocked_contact_info && (
                    <p className="mt-1 text-[10px] opacity-80">
                      (Contacto ocultado automáticamente)
                    </p>
                  )}
                </div>
                <span className="mt-0.5 text-[10px] text-muted-foreground">
                  {new Date(m.created_at).toLocaleTimeString("es-BO", {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {warningMsg && (
        <p className="rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-800">
          {warningMsg}
        </p>
      )}
      {errorMsg && (
        <p role="alert" className="text-xs text-red-600">
          {errorMsg}
        </p>
      )}

      <form onSubmit={handleSend} className="flex gap-2">
        <input
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Escribe un mensaje sobre el alcance o los hitos..."
          className="flex-1 rounded-md border px-3 py-1.5 text-sm"
        />
        <button
          type="submit"
          disabled={isPending || !body.trim()}
          className="rounded-md bg-foreground px-4 py-1.5 text-xs font-medium text-background disabled:opacity-50"
        >
          {isPending ? "Enviando..." : "Enviar"}
        </button>
      </form>
    </div>
  );
}
`,
  },
  {
    path: "src/app/(public)/projects/[id]/page.tsx",
    content: `import Link from "next/link";
import { notFound } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { SubmitProposalForm } from "@/components/proposals/SubmitProposalForm";
import {
  ConversationThread,
  type ThreadMessage,
} from "@/components/messaging/ConversationThread";

export const dynamic = "force-dynamic";

export default async function ProjectDetailPage({
  params,
}: {
  params: { id: string };
}) {
  const supabase = await createServerSupabaseClient();
  const { data: userData } = await supabase.auth.getUser();

  const { data: project } = await supabase
    .from("projects")
    .select("id, title, description, modality, budget_min_minor, budget_max_minor, client_profile_id, organization_id, status")
    .eq("id", params.id)
    .single();

  if (!project) notFound();

  let isOwner = userData.user?.id === project.client_profile_id;
  if (!isOwner && userData.user && project.organization_id) {
    const { data: member } = await supabase
      .from("organization_members")
      .select("role")
      .eq("organization_id", project.organization_id)
      .eq("profile_id", userData.user.id)
      .in("role", ["owner", "hiring_manager"])
      .maybeSingle();
    isOwner = Boolean(member);
  }

  let proposalCount = 0;
  if (isOwner) {
    const { count } = await supabase
      .from("proposals")
      .select("id", { count: "exact", head: true })
      .eq("project_id", project.id);
    proposalCount = count ?? 0;
  }

  let myProposal: {
    id: string;
    status: string;
    proposed_total_minor: number;
    conversationId: string | null;
    messages: ThreadMessage[];
  } | null = null;

  if (userData.user && !isOwner) {
    const { data: prop } = await supabase
      .from("proposals")
      .select("id, status, proposed_total_minor, conversations(id, messages(id, sender_id, body, has_blocked_contact_info, created_at))")
      .eq("project_id", project.id)
      .eq("freelancer_id", userData.user.id)
      .maybeSingle();

    if (prop) {
      const conv = Array.isArray(prop.conversations)
        ? prop.conversations[0]
        : prop.conversations;
      const rawMsgs = (conv?.messages ?? []) as ThreadMessage[];
      myProposal = {
        id: prop.id,
        status: prop.status,
        proposed_total_minor: prop.proposed_total_minor,
        conversationId: conv?.id ?? null,
        messages: [...rawMsgs].sort(
          (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
        ),
      };
    }
  }

  return (
    <main className="mx-auto max-w-3xl space-y-6 px-4 py-10">
      <div className="space-y-3 rounded-lg border p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">{project.title}</h1>
            <p className="mt-1 text-xs text-muted-foreground">
              Modalidad: {project.modality === "fixed_price" ? "Precio Fijo (1 hito)" : "Por Hitos"} · Presupuesto: \${(project.budget_min_minor / 100).toFixed(0)} – \${(project.budget_max_minor / 100).toFixed(0)} USD · Estado: {project.status}
            </p>
          </div>

          {isOwner && (
            <Link
              href={\`/projects/\${project.id}/proposals\`}
              className="inline-flex items-center gap-2 rounded-md bg-foreground px-4 py-2 text-xs font-medium text-background"
            >
              Ver Propuestas Recibidas
              <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-emerald-500 px-1.5 text-[11px] font-bold text-white">
                {proposalCount}
              </span>
            </Link>
          )}
        </div>

        <p className="whitespace-pre-wrap pt-2 text-sm">{project.description}</p>
      </div>

      {userData.user && !isOwner && myProposal && (
        <section className="space-y-4 rounded-lg border p-6">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold">Tu Propuesta Enviada</h2>
            <span className="rounded bg-muted px-2 py-0.5 text-xs font-medium">
              {myProposal.status} · \${(myProposal.proposed_total_minor / 100).toFixed(2)} USD
            </span>
          </div>
          {myProposal.conversationId && (
            <ConversationThread
              conversationId={myProposal.conversationId}
              currentUserId={userData.user.id}
              messages={myProposal.messages}
              isContractActive={false}
            />
          )}
        </section>
      )}

      {userData.user && !isOwner && !myProposal && project.status === "published" && (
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
];

for (const file of files) {
  const fullPath = path.resolve(process.cwd(), file.path);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, file.content, "utf8");
  console.log(`✔ Creado/Actualizado: ${file.path}`);
}

console.log(`\n[MOD-03 Realtime + Alertas] Total de archivos escritos: ${files.length}`);