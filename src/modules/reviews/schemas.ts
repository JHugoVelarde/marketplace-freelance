import { z } from "zod";

export const submitReviewSchema = z
  .object({
    contractId: z.string().uuid(),
    rating: z.number().int().min(1, "Mínimo 1 estrella").max(5, "Máximo 5 estrellas"),
    comment: z.string().trim().min(10, "Comparte al menos 10 caracteres").max(1500),
  })
  .strict();
