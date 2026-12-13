import fs from "node:fs";
import path from "node:path";

const walletSyncContent = `"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";

export function WalletRealtimeSync({ userId }: { userId: string }) {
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
        .channel(\`wallet-sync:\${userId}\`)
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "withdrawal_requests",
            filter: \`freelancer_id=eq.\${userId}\`,
          },
          () => {
            router.refresh();
          }
        )
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "notifications",
            filter: \`recipient_id=eq.\${userId}\`,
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
  }, [userId, router]);

  return null;
}
`;

// 1. Crear WalletRealtimeSync.tsx
const syncPath = path.resolve(process.cwd(), "src/components/wallet/WalletRealtimeSync.tsx");
fs.mkdirSync(path.dirname(syncPath), { recursive: true });
fs.writeFileSync(syncPath, walletSyncContent, "utf8");
console.log("✔ Creado: src/components/wallet/WalletRealtimeSync.tsx");

// 2. Parchear src/app/(dashboard)/wallet/page.tsx
const walletPagePath = path.resolve(process.cwd(), "src/app/(dashboard)/wallet/page.tsx");
if (fs.existsSync(walletPagePath)) {
  let content = fs.readFileSync(walletPagePath, "utf8");

  if (!content.includes("WalletRealtimeSync")) {
    content = content.replace(
      'import { WithdrawalRequestForm } from "@/components/wallet/WithdrawalRequestForm";',
      'import { WithdrawalRequestForm } from "@/components/wallet/WithdrawalRequestForm";\nimport { WalletRealtimeSync } from "@/components/wallet/WalletRealtimeSync";'
    );
    content = content.replace(
      "  const admin = createAdminSupabaseClient();",
      `  const admin = createAdminSupabaseClient();

  await admin
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("recipient_id", userId)
    .in("event_type", ["withdrawal_paid", "withdrawal_rejected"])
    .is("read_at", null);`
    );
    content = content.replace(
      '<main className="mx-auto max-w-5xl space-y-8 px-4 py-10">',
      '<main className="mx-auto max-w-5xl space-y-8 px-4 py-10">\n      <WalletRealtimeSync userId={userId} />'
    );
    fs.writeFileSync(walletPagePath, content, "utf8");
    console.log("✔ Actualizado: src/app/(dashboard)/wallet/page.tsx (Realtime + lectura de alertas)");
  }
}

// 3. Parchear src/components/notifications/NotificationBell.tsx para enrutar alertas de retiro a /wallet
const bellPath = path.resolve(process.cwd(), "src/components/notifications/NotificationBell.tsx");
if (fs.existsSync(bellPath)) {
  let bellContent = fs.readFileSync(bellPath, "utf8");
  const target = '  if (n.entity_type === "contract") return `/contracts/${n.entity_id}`;';
  if (bellContent.includes(target) && !bellContent.includes('return "/wallet"')) {
    bellContent = bellContent.replace(
      target,
      `${target}\n  if (n.entity_type === "milestone") return "/wallet";`
    );
    fs.writeFileSync(bellPath, bellContent, "utf8");
    console.log("✔ Actualizado: src/components/notifications/NotificationBell.tsx (ruta a /wallet)");
  }
}

console.log("\n[Wallet Realtime] Mejoras aplicadas correctamente.");