import { z } from "zod";

export const switchActiveRoleSchema = z.object({
  targetRole: z.enum(["client", "freelancer"]),
}).strict();

export const upsertFreelancerProfileSchema = z.object({
  headline: z.string().trim().min(8, "Mínimo 8 caracteres").max(120),
  bio: z.string().trim().min(30, "Describe tu experiencia (mínimo 30 caracteres)").max(2000),
  hourlyRefMinor: z.number().int().min(0).max(100_000_00).nullable().optional(),
  availabilityStatus: z.enum(["available", "busy", "unavailable"]).default("available"),
  portfolioUrls: z.array(z.string().url("URL inválida")).max(5).default([]),
}).strict();

export const createOrganizationSchema = z.object({
  legalName: z.string().trim().min(3).max(160),
  tradeName: z.string().trim().max(120).optional().default(""),
  taxId: z.string().trim().min(5).max(40),
  taxIdType: z.enum(["NIT", "RUT", "RFC", "CUIT", "RUC", "OTRO"]),
  countryCode: z.string().trim().length(2).toUpperCase(),
  billingEmail: z.string().trim().email("Correo de facturación inválido"),
}).strict();

export const addOrgMemberSchema = z.object({
  organizationId: z.string().uuid(),
  memberEmail: z.string().trim().email(),
  role: z.enum(["hiring_manager", "finance_viewer"]),
}).strict();
