import crypto from "node:crypto";
import type { PaymentProviderAdapter } from "./payment-provider.interface";

export class MockPaymentAdapter implements PaymentProviderAdapter {
  readonly providerName = "mock";

  async createFundingIntent(params: Parameters<PaymentProviderAdapter["createFundingIntent"]>[0]) {
    return {
      providerTxRef: `mock_tx_${params.transactionId}`,
      status: "succeeded" as const,
    };
  }

  async verifyAndParseWebhook(rawBody: string, headers: Headers) {
    const sig = headers.get("x-mock-signature") ?? "";
    const secret = process.env.MOCK_WEBHOOK_SECRET ?? "dev_secret";
    const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
    if (sig !== expected) {
      throw new Error("Firma de webhook inválida");
    }
    return JSON.parse(rawBody);
  }

  async initiatePayout(params: Parameters<PaymentProviderAdapter["initiatePayout"]>[0]) {
    return { providerTxRef: `mock_payout_${params.payoutId}` };
  }

  async initiateRefund(params: Parameters<PaymentProviderAdapter["initiateRefund"]>[0]) {
    return { providerTxRef: `mock_refund_${params.transactionRef}` };
  }
}
