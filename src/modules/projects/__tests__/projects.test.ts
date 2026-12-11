import { describe, it, expect } from "vitest";
import { createProjectSchema } from "../schemas";
import { assertProjectTransition } from "@/lib/state-machine";
import { DomainError } from "@/lib/errors";

describe("Módulo 2 — Proyectos y Taxonomía", () => {
  it("rechaza presupuesto máximo menor al mínimo", () => {
    const res = createProjectSchema.safeParse({
      categoryId: 1,
      title: "Desarrollo de plataforma web en Next.js",
      description: "Necesitamos desarrollar una aplicación web con autenticación y panel de control.",
      modality: "fixed_price",
      budgetMinMinor: 50000,
      budgetMaxMinor: 30000,
      skillIds: [1, 2],
      publishNow: true,
    });
    expect(res.success).toBe(false);
  });

  it("bloquea transición inválida draft -> contracted", () => {
    expect(() => assertProjectTransition("draft", "contracted")).toThrow(DomainError);
  });

  it("permite transición válida draft -> published", () => {
    expect(() => assertProjectTransition("draft", "published")).not.toThrow();
  });
});
