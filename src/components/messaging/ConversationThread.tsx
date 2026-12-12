"use client";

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
        .channel(`conv:${conversationId}`, {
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
            filter: `conversation_id=eq.${conversationId}`,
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
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
              peerOnline
                ? "bg-emerald-100 text-emerald-800"
                : "bg-muted text-muted-foreground"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                peerOnline ? "bg-emerald-600" : "bg-slate-400"
              }`}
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
                className={`flex flex-col ${isMine ? "items-end" : "items-start"}`}
              >
                <div
                  className={`max-w-[85%] rounded-lg px-3 py-2 text-xs ${
                    isMine
                      ? "bg-foreground text-background"
                      : "border bg-background text-foreground"
                  }`}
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
