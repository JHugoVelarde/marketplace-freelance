"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { requestWithdrawalAction } from "@/modules/wallet/actions";

interface WithdrawalRequestFormProps {
  availableBalanceMinor: number;
}

export function WithdrawalRequestForm({
  availableBalanceMinor,
}: WithdrawalRequestFormProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [amountUsd, setAmountUsd] = useState((availableBalanceMinor / 100).toFixed(2));
  const [payoutMethod, setPayoutMethod] = useState<
    "bank_transfer_bo" | "qr_bolivia" | "bank_transfer_intl"
  >("bank_transfer_bo");
  const [accountHolder, setAccountHolder] = useState("");
  const [bankName, setBankName] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    const parsedUsd = Number.parseFloat(amountUsd);
    if (Number.isNaN(parsedUsd) || parsedUsd < 1) {
      setError("Ingresa un monto válido (mínimo $1.00 USD).");
      return;
    }

    const amountMinor = Math.round(parsedUsd * 100);
    if (amountMinor > availableBalanceMinor) {
      setError("El monto supera tu saldo disponible.");
      return;
    }

    startTransition(async () => {
      const res = await requestWithdrawalAction({
        amountMinor,
        payoutMethod,
        accountHolder,
        bankName,
        accountNumber,
        notes: notes.trim() || undefined,
      });

      if (!res.ok) {
        setError(res.error.message);
        return;
      }

      setSuccessMsg("Solicitud de retiro enviada. Administración procesará tu transferencia.");
      setNotes("");
      router.refresh();
    });
  };

  if (availableBalanceMinor < 100) {
    return (
      <div className="rounded-lg border bg-muted/20 p-4 text-xs text-muted-foreground">
        Necesitas al menos <strong>$1.00 USD</strong> de saldo disponible para solicitar un retiro.
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4 rounded-lg border p-5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">Solicitar retiro de fondos</h2>
        <button
          type="button"
          onClick={() => setAmountUsd((availableBalanceMinor / 100).toFixed(2))}
          className="text-xs underline text-muted-foreground hover:text-foreground"
        >
          Retirar todo (${(availableBalanceMinor / 100).toFixed(2)} USD)
        </button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label className="block text-xs font-medium">Monto a retirar (USD)</label>
          <input
            type="number"
            step="0.01"
            min="1"
            max={(availableBalanceMinor / 100).toFixed(2)}
            required
            value={amountUsd}
            onChange={(e) => setAmountUsd(e.target.value)}
            className="w-full rounded border bg-background px-3 py-1.5 text-sm"
          />
        </div>

        <div className="space-y-1">
          <label className="block text-xs font-medium">Método de cobro</label>
          <select
            value={payoutMethod}
            onChange={(e) =>
              setPayoutMethod(
                e.target.value as "bank_transfer_bo" | "qr_bolivia" | "bank_transfer_intl"
              )
            }
            className="w-full rounded border bg-background px-3 py-1.5 text-sm"
          >
            <option value="bank_transfer_bo">Transferencia Bancaria Bolivia</option>
            <option value="qr_bolivia">QR Bolivia (Simple)</option>
            <option value="bank_transfer_intl">Transferencia Internacional / SWIFT</option>
          </select>
        </div>

        <div className="space-y-1">
          <label className="block text-xs font-medium">Titular de la cuenta</label>
          <input
            type="text"
            required
            value={accountHolder}
            onChange={(e) => setAccountHolder(e.target.value)}
            placeholder="Nombre completo del beneficiario"
            className="w-full rounded border bg-background px-3 py-1.5 text-sm"
          />
        </div>

        <div className="space-y-1">
          <label className="block text-xs font-medium">Banco o billetera</label>
          <input
            type="text"
            required
            value={bankName}
            onChange={(e) => setBankName(e.target.value)}
            placeholder="Ej. Banco Unión, BNB, Mercantil, Wise"
            className="w-full rounded border bg-background px-3 py-1.5 text-sm"
          />
        </div>
      </div>

      <div className="space-y-1">
        <label className="block text-xs font-medium">
          Número de cuenta / Teléfono o referencia para QR
        </label>
        <input
          type="text"
          required
          value={accountNumber}
          onChange={(e) => setAccountNumber(e.target.value)}
          placeholder="Número de cuenta, CI/NIT o instrucciones"
          className="w-full rounded border bg-background px-3 py-1.5 text-sm"
        />
      </div>

      <div className="space-y-1">
        <label className="block text-xs font-medium">Notas adicionales (opcional)</label>
        <input
          type="text"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Ej. Cuenta en bolivianos / tipo caja de ahorro"
          className="w-full rounded border bg-background px-3 py-1.5 text-sm"
        />
      </div>

      {error && (
        <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </p>
      )}
      {successMsg && (
        <p className="rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
          {successMsg}
        </p>
      )}

      <button
        type="submit"
        disabled={isPending}
        className="rounded bg-foreground px-4 py-2 text-xs font-medium text-background disabled:opacity-50"
      >
        {isPending ? "Enviando solicitud..." : "Solicitar retiro"}
      </button>
    </form>
  );
}
