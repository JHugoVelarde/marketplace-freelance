#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const files = [
  {
    path: "src/modules/messaging/schemas.ts",
    content: `import { z } from "zod";

export const sendMessageSchema = z
  .object({
    conversationId: z.string().uuid(),
    body: z.string().trim().min(1, "Escribe un mensaje").max(3000),
    attachmentPaths: z.array(z.string().min(5)).max(5).default([]),
  })
  .strict();
`,
  },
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

  // RLS valida que el usuario sea participante de esta conversación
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
    .select("id")
    .single();

  if (insErr || !message) {
    throw new DomainError("INTERNAL_ERROR", "No se pudo enviar el mensaje.");
  }

  return {
    messageId: message.id as string,
    hasBlockedContactInfo,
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

export async function sendMessageAction(
  rawInput: unknown
): Promise<ActionResult<{ messageId: string; hasBlockedContactInfo: boolean }>> {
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
    path: "src/components/proposals/AcceptProposalButton.tsx",
    content: `"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { acceptProposalAction } from "@/modules/proposals/actions";

export function AcceptProposalButton({ proposalId }: { proposalId: string }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleAccept = () => {
    if (isPending) return;
    setErrorMsg(null);

    startTransition(async () => {
      try {
        const res = await acceptProposalAction({ proposalId });
        if (!res.ok) {
          setErrorMsg(res.error.message);
        } else {
          router.push(\`/contracts/\${res.data.contractId}\`);
          router.refresh();
        }
      } catch {
        setErrorMsg("Error de red al aceptar la propuesta.");
      }
    });
  };

  return (
    <div className="space-y-1">
      <button
        type="button"
        disabled={isPending}
        onClick={handleAccept}
        className="rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
      >
        {isPending ? "Creando contrato..." : "Aceptar Propuesta y Crear Contrato"}
      </button>
      {errorMsg && <p role="alert" className="text-xs text-red-600">{errorMsg}</p>}
    </div>
  );
}
`,
  },
  {
    path: "src/app/(dashboard)/projects/[id]/proposals/page.tsx",
    content: `import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { AcceptProposalButton } from "@/components/proposals/AcceptProposalButton";
import {
  ConversationThread,
  type ThreadMessage,
} from "@/components/messaging/ConversationThread";

export const dynamic = "force-dynamic";

export default async function ProjectProposalsPage({
  params,
}: {
  params: { id: string };
}) {
  const supabase = await createServerSupabaseClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect("/login");

  const { data: project } = await supabase
    .from("projects")
    .select("id, title, status, modality, client_profile_id, organization_id")
    .eq("id", params.id)
    .single();

  if (!project) notFound();

  const { data: proposals } = await supabase
    .from("proposals")
    .select(
      "id, freelancer_id, cover_letter, proposed_total_minor, estimated_days, status, created_at, proposal_milestones(id, position, title, description, amount_minor, due_days), conversations(id, messages(id, sender_id, body, has_blocked_contact_info, created_at))"
    )
    .eq("project_id", project.id)
    .order("created_at", { ascending: false });

  const { data: existingContract } = await supabase
    .from("contracts")
    .select("id")
    .eq("project_id", project.id)
    .maybeSingle();

  return (
    <main className="mx-auto max-w-4xl space-y-6 px-4 py-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href={\`/projects/\${project.id}\`} className="text-xs text-muted-foreground hover:underline">
            ← Volver al requerimiento
          </Link>
          <h1 className="mt-1 text-2xl font-bold">Propuestas: {project.title}</h1>
          <p className="text-xs text-muted-foreground">Estado del proyecto: {project.status}</p>
        </div>

        {existingContract && (
          <Link
            href={\`/contracts/\${existingContract.id}\`}
            className="rounded-md bg-foreground px-4 py-2 text-xs font-medium text-background"
          >
            Ir al Contrato Activo
          </Link>
        )}
      </div>

      {!proposals || proposals.length === 0 ? (
        <div className="rounded-lg border p-8 text-center text-sm text-muted-foreground">
          Aún no has recibido propuestas para este requerimiento.
        </div>
      ) : (
        <div className="space-y-6">
          {proposals.map((prop) => {
            const conv = Array.isArray(prop.conversations)
              ? prop.conversations[0]
              : prop.conversations;
            const rawMessages = (conv?.messages ?? []) as ThreadMessage[];
            const sortedMessages = [...rawMessages].sort(
              (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
            );
            const milestones = [...(prop.proposal_milestones ?? [])].sort(
              (a, b) => a.position - b.position
            );

            return (
              <article key={prop.id} className="space-y-4 rounded-lg border p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <span className="rounded bg-muted px-2 py-0.5 text-xs font-medium">
                      Estado: {prop.status}
                    </span>
                    <p className="mt-2 text-sm font-semibold">
                      Total propuesto: \${(prop.proposed_total_minor / 100).toFixed(2)} USD · {prop.estimated_days} días
                    </p>
                  </div>

                  {["published", "in_negotiation"].includes(project.status) &&
                    ["submitted", "shortlisted"].includes(prop.status) && (
                      <AcceptProposalButton proposalId={prop.id} />
                    )}
                </div>

                <p className="whitespace-pre-wrap text-sm text-muted-foreground">
                  {prop.cover_letter}
                </p>

                {milestones.length > 0 && (
                  <div className="space-y-1.5 rounded bg-muted/30 p-3">
                    <p className="text-xs font-semibold">Hitos propuestos:</p>
                    {milestones.map((m) => (
                      <div key={m.id} className="flex justify-between text-xs">
                        <span>
                          {m.position}. {m.title} ({m.due_days}d)
                        </span>
                        <span className="font-medium">\${(m.amount_minor / 100).toFixed(2)} USD</span>
                      </div>
                    ))}
                  </div>
                )}

                {conv?.id && (
                  <ConversationThread
                    conversationId={conv.id}
                    currentUserId={userData.user.id}
                    messages={sortedMessages}
                    isContractActive={false}
                  />
                )}
              </article>
            );
          })}
        </div>
      )}
    </main>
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
              className="rounded-md bg-foreground px-4 py-2 text-xs font-medium text-background"
            >
              Ver Propuestas Recibidas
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

console.log(`\n[MOD-03 UI] Total de archivos escritos: ${files.length}`);