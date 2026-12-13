"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";

interface NotificationItem {
  id: string;
  event_type?: string;
  title: string;
  body: string;
  entity_type: string;
  entity_id: string;
  read_at: string | null;
  created_at: string;
}

function getNotificationHref(n: NotificationItem) {
  if (n.event_type === "org_member_added" || n.entity_type === "organization") return "/settings/context";
  if (n.entity_type === "project") return `/projects/${n.entity_id}/proposals`;
  if (n.entity_type === "contract") return `/contracts/${n.entity_id}`;
  if (n.entity_type === "milestone") return "/wallet";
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
        .select("id, event_type, title, body, entity_type, entity_id, read_at, created_at")
        .eq("recipient_id", userId)
        .order("created_at", { ascending: false })
        .limit(10);

      if (active && data) setItems(data);
      if (!active) return;

      channel = supabase
        .channel(`notif:${userId}`)
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "notifications",
            filter: `recipient_id=eq.${userId}`,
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
            filter: `recipient_id=eq.${userId}`,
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
      .select("id, event_type, title, body, entity_type, entity_id, read_at, created_at")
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
                    className={`block rounded border p-2 text-xs hover:bg-muted/50 ${
                      !n.read_at ? "border-foreground/30 bg-muted/30" : ""
                    }`}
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
