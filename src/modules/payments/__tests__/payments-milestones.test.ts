import { describe, it, expect } from "vitest";
import crypto from "node:crypto";
import { assertMilestoneTransition } from "@/lib/state-machine";
import { MockPaymentAdapter } from "../adapters/mock.adapter";
import { DomainError } from "@/lib/errors";

describe("Módulo 4 — Pagos, Hitos y Máquinas de Estado", () => {
  it("impide aprobar un hito pendiente sin fondeo ni entrega previa", () => {
    expect(() => assertMilestoneTransition("pending", "approved")).toThrow(DomainError);
  });

  it("impide liberar fondos sin pasar por approved", () => {
    expect(() => assertMilestoneTransition("submitted_for_review", "released")).toThrow(DomainError);
  });

  it("valida firma HMAC correcta en MockPaymentAdapter y rechaza firma adulterada", async () => {
    const adapter = new MockPaymentAdapter();
    const body = JSON.stringify({ externalEventId: "evt_1", transactionId: "tx_1", providerTxRef: "ref_1", status: "succeeded" });
    const sig = crypto.createHmac("sha256", "dev_secret").update(body).digest("hex");

    const parsed = await adapter.verifyAndParseWebhook(body, new Headers({ "x-mock-signature": sig }));
    expect(parsed.externalEventId).toBe("evt_1");

    await expect(
      adapter.verifyAndParseWebhook(body, new Headers({ "x-mock-signature": "bad_sig" }))
    ).rejects.toThrow();
  });
});
