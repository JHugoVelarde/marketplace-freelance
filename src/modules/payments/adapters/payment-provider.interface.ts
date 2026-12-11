export interface FundingIntentParams {
  transactionId: string;
  milestoneId: string;
  amountMinorUnits: number;
  currency: "USD";
  payerEmail: string;
  idempotencyKey: string;
}

export interface FundingIntentResult {
  providerTxRef: string;
  status: "initiated" | "pending_verification" | "succeeded";
  checkoutUrl?: string;
  qrInstructions?: {
    referenceCode: string;
    localAmountMinor: number;
    localCurrency: "BOB";
    exchangeRateMicros: number;
  };
}

export interface ParsedWebhookEvent {
  externalEventId: string;
  transactionId: string;
  providerTxRef: string;
  status: "succeeded" | "failed";
}

export interface PaymentProviderAdapter {
  readonly providerName: string;
  createFundingIntent(params: FundingIntentParams): Promise<FundingIntentResult>;
  verifyAndParseWebhook(rawBody: string, headers: Headers): Promise<ParsedWebhookEvent>;
  initiatePayout(params: { payoutId: string; amountMinorUnits: number; currency: "USD"; idempotencyKey: string }): Promise<{ providerTxRef: string }>;
  initiateRefund(params: { transactionRef: string; amountMinorUnits: number; reason: string; idempotencyKey: string }): Promise<{ providerTxRef: string }>;
}
