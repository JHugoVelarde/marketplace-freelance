import { z } from "zod";

export const sendMessageSchema = z
  .object({
    conversationId: z.string().uuid(),
    body: z.string().trim().min(1, "Escribe un mensaje").max(3000),
    attachmentPaths: z.array(z.string().min(5)).max(5).default([]),
  })
  .strict();
