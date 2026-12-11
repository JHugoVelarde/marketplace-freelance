import { z } from "zod";

export const proposalMilestoneInputSchema = z
  .object({
    title: z.string().trim().min(4, "Mínimo 4 caracteres").max(120),
    description: z.string().trim().min(10, "Mínimo 10 caracteres").max(1000),
    amountMinor: z.number().int().positive("El monto debe ser mayor a 0"),
    dueDays: z.number().int().min(1).max(365),
  })
  .strict();

export const submitProposalSchema = z
  .object({
    projectId: z.string().uuid(),
    coverLetter: z.string().trim().min(30, "Explica tu enfoque (mín. 30 caracteres)").max(3000),
    estimatedDays: z.number().int().min(1).max(365),
    milestones: z.array(proposalMilestoneInputSchema).min(1).max(10),
  })
  .strict();

export const acceptProposalSchema = z
  .object({
    proposalId: z.string().uuid(),
  })
  .strict();
