"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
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
  messages,
  isContractActive = false,
}: ConversationThreadProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [body, setBody] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [warningMsg, setWarningMsg] = useState<string | null>(null);

  const handleSend = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isPending || !body.trim()) return;

    setErrorMsg(null);
    setWarningMsg(null);

    startTransition(async () => {
      try {
        const res = await sendMessageAction({
          conversationId,
          body,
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
          router.refresh();
        }
      } catch {
        setErrorMsg("Error de red al enviar el mensaje.");
      }
    });
  };

  return (
    <div className="space-y-3 rounded-lg border p-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">Mensajería Trazable</h3>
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
