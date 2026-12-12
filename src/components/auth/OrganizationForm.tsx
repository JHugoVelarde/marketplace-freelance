"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createOrganizationAction } from "@/modules/auth-profiles/actions";

export function OrganizationForm() {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isPending) return;

    setErrorMsg(null);
    setSuccessMsg(null);
    setFieldErrors({});

    const formEl = e.currentTarget;
    const form = new FormData(formEl);

    const payload = {
      legalName: String(form.get("legalName") ?? ""),
      tradeName: String(form.get("tradeName") ?? ""),
      taxId: String(form.get("taxId") ?? ""),
      taxIdType: String(form.get("taxIdType") ?? "NIT"),
      countryCode: String(form.get("countryCode") ?? "BO"),
      billingEmail: String(form.get("billingEmail") ?? ""),
    };

    startTransition(async () => {
      try {
        const res = await createOrganizationAction(payload);
        if (!res.ok) {
          setErrorMsg(res.error.message);
          if (res.error.fieldErrors) setFieldErrors(res.error.fieldErrors);
        } else {
          setSuccessMsg("Cuenta de empresa registrada correctamente.");
          formEl.reset();
          router.refresh();
        }
      } catch {
        setErrorMsg("Error de red al registrar la empresa.");
      }
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className="block text-sm font-medium">Razón social</label>
          <input name="legalName" required className="mt-1 w-full rounded-md border px-3 py-2 text-sm" />
          {fieldErrors.legalName && <p className="text-xs text-red-600">{fieldErrors.legalName[0]}</p>}
        </div>
        <div>
          <label className="block text-sm font-medium">Nombre comercial (opcional)</label>
          <input name="tradeName" className="mt-1 w-full rounded-md border px-3 py-2 text-sm" />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div>
          <label className="block text-sm font-medium">Tipo ID fiscal</label>
          <select name="taxIdType" defaultValue="NIT" className="mt-1 w-full rounded-md border px-3 py-2 text-sm">
            <option value="NIT">NIT (BO/CO/GT)</option>
            <option value="RUC">RUC (PE/EC/PY)</option>
            <option value="RUT">RUT (CL/UY)</option>
            <option value="RFC">RFC (MX)</option>
            <option value="CUIT">CUIT (AR)</option>
            <option value="OTRO">OTRO</option>
          </select>
        </div>
        <div>
          <label className="block text-sm font-medium">Número fiscal</label>
          <input name="taxId" required className="mt-1 w-full rounded-md border px-3 py-2 text-sm" />
          {fieldErrors.taxId && <p className="text-xs text-red-600">{fieldErrors.taxId[0]}</p>}
        </div>
        <div>
          <label className="block text-sm font-medium">País (ISO 2)</label>
          <input name="countryCode" defaultValue="BO" maxLength={2} required className="mt-1 w-full rounded-md border px-3 py-2 text-sm uppercase" />
        </div>
      </div>

      <div>
        <label className="block text-sm font-medium">Correo de facturación</label>
        <input name="billingEmail" type="email" required className="mt-1 w-full rounded-md border px-3 py-2 text-sm" />
        {fieldErrors.billingEmail && <p className="text-xs text-red-600">{fieldErrors.billingEmail[0]}</p>}
      </div>

      {errorMsg && <p role="alert" className="text-xs text-red-600">{errorMsg}</p>}
      {successMsg && <p className="text-xs text-emerald-700">{successMsg}</p>}

      <button
        type="submit"
        disabled={isPending}
        className="rounded-md bg-foreground px-4 py-2 text-sm font-medium text-background disabled:opacity-50"
      >
        {isPending ? "Registrando..." : "Crear Cuenta de Empresa"}
      </button>
    </form>
  );
}
