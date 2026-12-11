"use server";

import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { DomainError, toActionError, type ActionResult } from "@/lib/errors";
import { requireAuthenticatedUser } from "@/modules/auth-profiles/service";
import { submitReviewSchema } from "./schemas";

export async function submitReviewAction(
  rawInput: unknown
): Promise<ActionResult<{ reviewId: string; publishedNow: boolean }>> {
  try {
    const parsed = submitReviewSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError("VALIDATION_ERROR", "Revisa tu calificación.", parsed.error.flatten().fieldErrors);
    }

    const supabase = await createServerSupabaseClient();
    const user = await requireAuthenticatedUser(supabase);
    const admin = createAdminSupabaseClient();

    const { data, error } = await admin.rpc("submit_blind_review", {
      p_contract_id: parsed.data.contractId,
      p_reviewer_id: user.id,
      p_rating: parsed.data.rating,
      p_comment: parsed.data.comment,
    });

    if (error || !data?.[0]) {
      throw new DomainError("CONFLICT_STATE", error?.message ?? "No se pudo registrar la reseña.");
    }

    revalidatePath(`/contracts/${parsed.data.contractId}`);
    return {
      ok: true,
      data: { reviewId: data[0].review_id, publishedNow: data[0].published_now },
    };
  } catch (err) {
    return toActionError(err);
  }
}
