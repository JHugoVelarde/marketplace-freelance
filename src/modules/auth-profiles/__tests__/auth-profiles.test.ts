import { describe, it, expect, vi } from "vitest";
import { createOrganizationSchema, switchActiveRoleSchema } from "../schemas";
import { switchActiveRole } from "../service";
import { DomainError } from "@/lib/errors";

describe("Módulo 1 — Auth, Identidad Dual y Empresas", () => {
  it("rechaza campos desconocidos (mass assignment) en createOrganizationSchema", () => {
    const result = createOrganizationSchema.safeParse({
      legalName: "Andes Tech SRL",
      taxId: "123456789",
      taxIdType: "NIT",
      countryCode: "BO",
      billingEmail: "finanzas@andestech.bo",
      is_admin: true,
    });
    expect(result.success).toBe(false);
  });

  it("impide cambiar a modo freelancer si can_act_as_freelancer es false", async () => {
    const mockSupabase = {
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "u1" } }, error: null }) },
      from: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({
              data: { id: "u1", can_act_as_client: true, can_act_as_freelancer: false, active_role: "client" },
              error: null,
            }),
          }),
        }),
      }),
    } as never;

    await expect(
      switchActiveRole(mockSupabase, switchActiveRoleSchema.parse({ targetRole: "freelancer" }))
    ).rejects.toThrow(DomainError);
  });
});
