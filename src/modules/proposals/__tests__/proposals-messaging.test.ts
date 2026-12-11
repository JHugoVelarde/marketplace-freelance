import { describe, it, expect } from "vitest";
import { calculateContractAmounts } from "@/lib/money";
import { assertProposalTransition } from "@/lib/state-machine";
import { sanitizePreContractMessage } from "@/modules/messaging/anti-evasion";
import { DomainError } from "@/lib/errors";

describe("Módulo 3 — Propuestas, Contratos y Anti-Evasión", () => {
  it("calcula montos exactos con comisión 0% / 0%", () => {
    const res = calculateContractAmounts(15000, 0, 0);
    expect(res.netPayoutMinor).toBe(15000);
    expect(res.totalClientChargeMinor).toBe(15000);
  });

  it("bloquea transición inválida rejected -> accepted", () => {
    expect(() => assertProposalTransition("rejected", "accepted")).toThrow(DomainError);
  });

  it("oculta correo, teléfono y enlace wa.me antes de fondear el contrato", () => {
    const res = sanitizePreContractMessage(
      "Escríbeme a dev@test.bo o al +591 70012345 o https://wa.me/59170012345",
      false
    );
    expect(res.hasBlockedContactInfo).toBe(true);
    expect(res.sanitizedBody).not.toContain("dev@test.bo");
    expect(res.sanitizedBody).not.toContain("70012345");
    expect(res.sanitizedBody).not.toContain("wa.me");
  });

  it("permite compartir contacto cuando el contrato ya está active", () => {
    const res = sanitizePreContractMessage("Mi correo es dev@test.bo", true);
    expect(res.hasBlockedContactInfo).toBe(false);
    expect(res.sanitizedBody).toContain("dev@test.bo");
  });
});
