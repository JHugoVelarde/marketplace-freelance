export function calculateContractAmounts(
  grossAmountMinor: number,
  clientFeeBps = 0,
  freelancerFeeBps = 0
) {
  if (!Number.isInteger(grossAmountMinor) || grossAmountMinor <= 0) {
    throw new Error("El monto bruto debe ser un entero positivo en centavos.");
  }
  const clientFeeMinor = Math.round((grossAmountMinor * clientFeeBps) / 10000);
  const freelancerFeeMinor = Math.round((grossAmountMinor * freelancerFeeBps) / 10000);
  const netPayoutMinor = grossAmountMinor - freelancerFeeMinor;
  const totalClientChargeMinor = grossAmountMinor + clientFeeMinor;

  return {
    grossAmountMinor,
    clientFeeMinor,
    freelancerFeeMinor,
    netPayoutMinor,
    totalClientChargeMinor,
  };
}
