import { z } from "zod";

export const createProjectSchema = z
  .object({
    organizationId: z.string().uuid().nullable().optional(),
    categoryId: z.number().int().positive("Selecciona una categoría"),
    title: z.string().trim().min(10, "Mínimo 10 caracteres").max(140),
    description: z.string().trim().min(40, "Describe el requerimiento (mín. 40 caracteres)").max(5000),
    modality: z.enum(["fixed_price", "milestones"]),
    budgetMinMinor: z.number().int().positive("Presupuesto mínimo debe ser mayor a 0"),
    budgetMaxMinor: z.number().int().positive(),
    skillIds: z.array(z.number().int().positive()).min(1, "Elige al menos 1 habilidad").max(10),
    publishNow: z.boolean().default(false),
  })
  .strict()
  .refine((d) => d.budgetMaxMinor >= d.budgetMinMinor, {
    message: "El presupuesto máximo debe ser mayor o igual al mínimo",
    path: ["budgetMaxMinor"],
  });

export const searchProjectsSchema = z
  .object({
    query: z.string().trim().max(120).optional(),
    categoryId: z.number().int().positive().optional(),
    modality: z.enum(["fixed_price", "milestones"]).optional(),
    minBudgetMinor: z.number().int().nonnegative().optional(),
    skillIds: z.array(z.number().int().positive()).max(10).optional(),
    cursor: z.string().datetime().optional(),
    limit: z.number().int().min(1).max(50).default(20),
  })
  .strict();

export const transitionProjectStatusSchema = z
  .object({
    projectId: z.string().uuid(),
    targetStatus: z.enum(["published", "cancelled"]),
  })
  .strict();
