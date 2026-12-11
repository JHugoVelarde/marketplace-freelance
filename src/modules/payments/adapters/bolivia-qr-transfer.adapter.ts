import type { PaymentProviderAdapter } from "./payment-provider.interface";

export class BoliviaQRTransferAdapter implements PaymentProviderAdapter {
  readonly providerName = "bolivia_qr";
  private readonly defaultRateMicros = 6_960_000;

  async createFundingIntent(params: Parameters<PaymentProviderAdapter["createFundingIntent"]>[0]) {
    const rateMicros = Number(process.env.BOLIVIA_EXCHANGE_RATE_MICROS ?? this.defaultRateMicros);
    const localAmountMinor = Math.round((params.amountMinorUnits * rateMicros) / 1_000_000);
    const ref = `BO-QR-${params.transactionId.slice(0, 8).toUpperCase()}`;

    return {
      providerTxRef: ref,
      status: "pending_verification" as const,
      qrInstructions: {
        referenceCode: ref,
        localAmountMinor,
        localCurrency: "BOB" as const,
        exchangeRateMicros: rateMicros,
      },
    };
  }

  async verifyAndParseWebhook(): Promise<never> {
    throw new Error("BoliviaQRTransferAdapter usa verificación de comprobante por Admin o conciliación bancaria");
  }

  async initiatePayout(params: Parameters<PaymentProviderAdapter["initiatePayout"]>[0]) {
    return { providerTxRef: `bo_payout_${params.payoutId}` };
  }

  async initiateRefund(params: Parameters<PaymentProviderAdapter["initiateRefund"]>[0]) {
    return { providerTxRef: `bo_refund_${params.transactionRef}` };
  }
}
