import { describe, it, expect } from "vitest";
import { submitReviewSchema } from "../schemas";
import { validateDisputeSplitAmounts } from "@/modules/admin/service";
import { DomainError } from "@/lib/errors";

describe("Módulo 5 — Reseñas y Panel Admin", () => {
  it("rechaza calificaciones fuera de rango 1-5 o campos extra", () => {
    expect(
      submitReviewSchema.safeParse({
        contractId: "11111111-1111-1111-1111-111111111111",
        rating: 6,
        comment: "Excelente trabajo en todo momento.",
      }).success
    ).toBe(false);
  });

  it("exige cuadre exacto al centavo en resolución split de disputas", () => {
    expect(() => validateDisputeSplitAmounts(10000, 6000, 3000)).toThrow(DomainError);
    expect(() => validateDisputeSplitAmounts(10000, 6000, 4000)).not.toThrow();
  });
});
