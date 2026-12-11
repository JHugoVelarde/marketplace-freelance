import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { DomainError } from "@/lib/errors";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { requireAuthenticatedUser } from "@/modules/auth-profiles/service";

export const resolveDisputeSchema = z
  .object({
    disputeId: z.string().uuid(),
    resolution: z.enum(["resolved_release", "resolved_refund", "resolved_split"]),
    freelancerAwardMinor: z.number().int().nonnegative(),
    clientRefundMinor: z.number().int().nonnegative(),
    summary: z.string().trim().min(15).max(2000),
  })
  .strict();

export async function requireAdminUser(supabase: SupabaseClient) {
  const user = await requireAuthenticatedUser(supabase);
  const { data: profile } = await supabase
    .from("profiles")
    .select("is_admin")
    .eq("id", user.id)
    .single();

  if (!profile?.is_admin) {
    throw new DomainError("FORBIDDEN", "Acceso exclusivo para administradores.");
  }
  return user;
}

export async function verifyBoliviaFundingTx(
  supabase: SupabaseClient,
  transactionId: string,
  approve: boolean
) {
  const adminUser = await requireAdminUser(supabase);
  const adminClient = createAdminSupabaseClient();

  if (approve) {
    const { error } = await adminClient.rpc("confirm_milestone_funding", {
      p_transaction_id: transactionId,
      p_provider_tx_ref: `VERIFIED_BY_${adminUser.id.slice(0, 8)}`,
      p_actor_id: adminUser.id,
    });
    if (error) throw new DomainError("CONFLICT_STATE", error.message);
    return { status: "succeeded" };
  }

  const { error } = await adminClient
    .from("payment_transactions")
    .update({ status: "failed", updated_at: new Date().toISOString() })
    .eq("id", transactionId)
    .eq("status", "pending_verification");

  if (error) throw new DomainError("INTERNAL_ERROR", "No se pudo rechazar la transacción.");
  return { status: "failed" };
}

export function validateDisputeSplitAmounts(
  milestoneAmountMinor: number,
  freelancerAwardMinor: number,
  clientRefundMinor: number
) {
  if (freelancerAwardMinor + clientRefundMinor !== milestoneAmountMinor) {
    throw new DomainError(
      "VALIDATION_ERROR",
      "La suma del monto al freelancer y el reembolso al cliente debe cuadrar exactamente con el hito."
    );
  }
}
