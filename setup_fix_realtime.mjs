#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const files = [
  {
    path: "src/modules/messaging/service.ts",
    content: `import type { SupabaseClient } from "@supabase/supabase-js";
import type { z } from "zod";
import { DomainError } from "@/lib/errors";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { requireAuthenticatedUser } from "@/modules/auth-profiles/service";
import { sanitizePreContractMessage } from "./anti-evasion";
import type { sendMessageSchema } from "./schemas";

export async function sendMessage(
  supabase: SupabaseClient,
  input: z.infer<typeof sendMessageSchema>
) {
  const user = await requireAuthenticatedUser(supabase);

  const { data: conversation, error: convErr } = await supabase
    .from("conversations")
    .select("id, proposal_id, contract_id")
    .eq("id", input.conversationId)
    .single();

  if (convErr || !conversation) {
    throw new DomainError("FORBIDDEN", "No tienes acceso a esta conversación.");
  }

  let isContractActive = false;
  if (conversation.contract_id) {
    const { data: contract } = await supabase
      .from("contracts")
      .select("status")
      .eq("id", conversation.contract_id)
      .single();

    isContractActive = contract?.status === "active" || contract?.status === "completed";
  }

  const { sanitizedBody, hasBlockedContactInfo } = sanitizePreContractMessage(
    input.body,
    isContractActive
  );

  const admin = createAdminSupabaseClient();
  const { data: message, error: insErr } = await admin
    .from("messages")
    .insert({
      conversation_id: conversation.id,
      sender_id: user.id,
      body: sanitizedBody,
      has_blocked_contact_info: hasBlockedContactInfo,
      attachment_paths: input.attachmentPaths,
    })
    .select("id, sender_id, body, has_blocked_contact_info, created_at")
    .single();

  if (insErr || !message) {
    throw new DomainError("INTERNAL_ERROR", "No se pudo enviar el mensaje.");
  }

  return {
    messageId: message.id as string,
    hasBlockedContactInfo,
    message: {
      id: message.id as string,
      sender_id: message.sender_id as string,
      body: message.body as string,
      has_blocked_contact_info: Boolean(message.has_blocked_contact_info),
      created_at: message.created_at as string,
    },
  };
}
`,
  },
  {
    path: "src/modules/messaging/actions.ts",
    content: `"use server";

import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { DomainError, toActionError, type ActionResult } from "@/lib/errors";
import { sendMessageSchema } from "./schemas";
import * as service from "./service";

export interface SavedMessageDTO {
  id: string;
  sender_id: string;
  body: string;
  has_blocked_contact_info: boolean;
  created_at: string;
}

export async function sendMessageAction(
  rawInput: unknown
): Promise<
  ActionResult<{
    messageId: string;
    hasBlockedContactInfo: boolean;
    message: SavedMessageDTO;
  }>
> {
  try {
    const parsed = sendMessageSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError(
        "VALIDATION_ERROR",
        "Mensaje inválido.",
        parsed.error.flatten().fieldErrors
      );
    }

    const supabase = await createServerSupabaseClient();
    const data = await service.sendMessage(supabase, parsed.data);
    revalidatePath("/projects");
    revalidatePath("/contracts");
    return { ok: true, data };
  } catch (err) {
    return toActionError(err);
  }
}
`,
  },
  {
    path: "src/components/messaging/ConversationThread.tsx",
    content: `"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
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
  const channelRef = useRef<RealtimeChannel | null>(null);

  useEffect(() => {
    setMessages(initialMessages);
  }, [initialMessages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  useEffect(() => {
    const supabase = createBrowserSupabaseClient();
    let active = true;

    const appendUnique = (incoming: ThreadMessage) => {
      setMessages((prev) =>
        prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming]
      );
    };

    async function connectRealtime() {
      const { data } = await supabase.auth.getSession();
      if (data.session?.access_token) {
        supabase.realtime.setAuth(data.session.access_token);
      }
      if (!active) return;

      const channel = supabase
        .channel(\`conv:\${conversationId}\`, {
          config: {
            broadcast: { self: false },
            presence: { key: currentUserId },
          },
        })
        .on("broadcast", { event: "new_message" }, ({ payload }) => {
          if (payload && typeof payload === "object" && "id" in payload) {
            appendUnique(payload as ThreadMessage);
          }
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
            appendUnique(payload.new as ThreadMessage);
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

      channelRef.current = channel;
    }

    connectRealtime();

    return () => {
      active = false;
      if (channelRef.current) {
        supabase.removeChannel(channelRef.current);
        channelRef.current = null;
      }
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
          const saved = res.data.message;
          setBody("");
          setMessages((prev) =>
            prev.some((m) => m.id === saved.id) ? prev : [...prev, saved]
          );

          if (channelRef.current) {
            await channelRef.current.send({
              type: "broadcast",
              event: "new_message",
              payload: saved,
            });
          }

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
    path: "src/components/notifications/NotificationBell.tsx",
    content: `"use client";

import Link from "next/link";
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
        .subscribe();
    }

    init();

    return () => {
      active = false;
      if (channel) supabase.removeChannel(channel);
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
];

for (const file of files) {
  const fullPath = path.resolve(process.cwd(), file.path);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, file.content, "utf8");
  console.log(`✔ Actualizado: ${file.path}`);
}

console.log(`\n[Fix Realtime] Total de archivos actualizados: ${files.length}`);