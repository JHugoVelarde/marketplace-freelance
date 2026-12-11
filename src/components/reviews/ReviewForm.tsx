"use client";

import { useState, useTransition } from "react";
import { submitReviewAction } from "@/modules/reviews/actions";

export function ReviewForm({ contractId }: { contractId: string }) {
  const [isPending, startTransition] = useTransition();
  const [rating, setRating] = useState(5);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isPending) return;
    setErrorMsg(null);
    const form = new FormData(e.currentTarget);

    startTransition(async () => {
      try {
        const res = await submitReviewAction({
          contractId,
          rating,
          comment: String(form.get("comment") ?? ""),
        });
        if (!res.ok) {
          setErrorMsg(res.error.message);
        } else {
          setStatusMsg(
            res.data.publishedNow
              ? "Reseña publicada. Ambas partes han completado su calificación."
              : "Reseña guardada. Se publicará cuando la otra parte califique o tras 14 días."
          );
        }
      } catch {
        setErrorMsg("Error de red al enviar la reseña.");
      }
    });
  };

  if (statusMsg) {
    return <p className="rounded-md border bg-muted p-3 text-sm">{statusMsg}</p>;
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3 rounded-lg border p-4">
      <div className="flex items-center gap-2">
        <span className="text-sm font-medium">Calificación:</span>
        {[1, 2, 3, 4, 5].map((star) => (
          <button
            key={star}
            type="button"
            onClick={() => setRating(star)}
            className={`rounded border px-2 py-1 text-xs ${
              rating >= star ? "bg-amber-400 text-black" : "bg-background"
            }`}
          >
            {star} ★
          </button>
        ))}
      </div>
      <textarea
        name="comment"
        rows={3}
        required
        placeholder="Describe tu experiencia trabajando en este contrato..."
        className="w-full rounded-md border px-3 py-2 text-sm"
      />
      {errorMsg && <p role="alert" className="text-xs text-red-600">{errorMsg}</p>}
      <button
        type="submit"
        disabled={isPending}
        className="rounded bg-foreground px-3 py-1.5 text-xs font-medium text-background disabled:opacity-50"
      >
        {isPending ? "Enviando..." : "Enviar Reseña"}
      </button>
    </form>
  );
}
