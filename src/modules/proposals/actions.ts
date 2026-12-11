'use server';

import { revalidatePath } from 'next/cache';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { DomainError, toActionError, type ActionResult } from '@/lib/errors';
import { acceptProposalSchema, submitProposalSchema } from './schemas';
import * as service from './service';

export async function submitProposalAction(
  rawInput: unknown
): Promise<ActionResult<{ proposalId: string; proposedTotalMinor: number }>> {
  try {
    const parsed = submitProposalSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError(
        'VALIDATION_ERROR',
        'Revisa los campos de la propuesta.',
        parsed.error.flatten().fieldErrors
      );
    }
    const supabase = await createServerSupabaseClient();
    const data = await service.submitProposal(supabase, parsed.data);
    revalidatePath(`/projects/${parsed.data.projectId}`);
    return { ok: true, data };
  } catch (err) {
    return toActionError(err);
  }
}

export async function acceptProposalAction(
  rawInput: unknown
): Promise<ActionResult<{ contractId: string }>> {
  try {
    const parsed = acceptProposalSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 'Propuesta inválida.');
    }
    const supabase = await createServerSupabaseClient();
    const data = await service.acceptProposal(supabase, parsed.data);
    revalidatePath('/contracts');
    return { ok: true, data };
  } catch (err) {
    return toActionError(err);
  }
}
