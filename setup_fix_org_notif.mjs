import fs from "node:fs";
import path from "node:path";

// 1. Permitir entityType: "organization" en src/modules/notifications/service.ts
const notifServicePath = path.resolve(process.cwd(), "src/modules/notifications/service.ts");
if (fs.existsSync(notifServicePath)) {
  let content = fs.readFileSync(notifServicePath, "utf8");
  const oldUnion = 'entityType: "project" | "proposal" | "contract" | "milestone" | "dispute";';
  const newUnion = 'entityType: "project" | "proposal" | "contract" | "milestone" | "dispute" | "organization";';
  if (content.includes(oldUnion)) {
    content = content.replace(oldUnion, newUnion);
    fs.writeFileSync(notifServicePath, content, "utf8");
    console.log("✔ Actualizado: src/modules/notifications/service.ts");
  }
}

// 2. Cambiar entityType a "organization" en src/modules/auth-profiles/team-avatar-actions.ts
const teamActionsPath = path.resolve(process.cwd(), "src/modules/auth-profiles/team-avatar-actions.ts");
if (fs.existsSync(teamActionsPath)) {
  let content = fs.readFileSync(teamActionsPath, "utf8");
  const oldBlock = `        eventType: "org_member_added",
        title: "Te agregaron a una empresa",
        body: \`Ahora eres miembro (\${parsed.data.role}) de \${org?.legal_name ?? "una empresa"}.\`,
        entityType: "project",`;
  const newBlock = `        eventType: "org_member_added",
        title: "Te agregaron a una empresa",
        body: \`Ahora eres miembro (\${parsed.data.role}) de \${org?.legal_name ?? "una empresa"}.\`,
        entityType: "organization",`;
  if (content.includes(oldBlock)) {
    content = content.replace(oldBlock, newBlock);
    fs.writeFileSync(teamActionsPath, content, "utf8");
    console.log("✔ Actualizado: src/modules/auth-profiles/team-avatar-actions.ts");
  }
}

// 3. Enrutar org_member_added / organization a /settings/context en NotificationBell.tsx
const bellPath = path.resolve(process.cwd(), "src/components/notifications/NotificationBell.tsx");
if (fs.existsSync(bellPath)) {
  let content = fs.readFileSync(bellPath, "utf8");

  if (!content.includes("event_type?: string")) {
    content = content.replace(
      "  id: string;\n  title: string;",
      "  id: string;\n  event_type?: string;\n  title: string;"
    );
  }

  content = content.replaceAll(
    '.select("id, title, body, entity_type, entity_id, read_at, created_at")',
    '.select("id, event_type, title, body, entity_type, entity_id, read_at, created_at")'
  );

  if (!content.includes('return "/settings/context"')) {
    content = content.replace(
      "function getNotificationHref(n: NotificationItem) {",
      'function getNotificationHref(n: NotificationItem) {\n  if (n.event_type === "org_member_added" || n.entity_type === "organization") return "/settings/context";'
    );
  }

  fs.writeFileSync(bellPath, content, "utf8");
  console.log("✔ Actualizado: src/components/notifications/NotificationBell.tsx");
}

console.log("\n[Fix Notif Empresa] Corrección aplicada correctamente.");