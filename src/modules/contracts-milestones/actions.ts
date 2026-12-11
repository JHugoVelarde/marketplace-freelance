'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { DomainError, toActionError, type ActionResult } from '@/lib/errors';
import {
  assertMilestoneTransition,
  type MilestoneStatus,
} from '@/lib/state-machine';
import { requireAuthenticatedUser } from '@/modules/auth-profiles/service';
import { MockPaymentAdapter } from '@/modules/payments/adapters/mock.adapter';
import { BoliviaQRTransferAdapter } from '@/modules/payments/adapters/bolivia-qr-transfer.adapter';

const fundMilestoneSchema = z
  .object({
    milestoneId: z.string().uuid(),
    provider: z.enum(['mock', 'bolivia_qr', 'bolivia_transfer']),
    idempotencyKey: z.string().min(16).max(128),
    proofStoragePath: z.string().min(5).optional(),
  })
  .strict();

const reviewMilestoneSchema = z
  .object({
    milestoneId: z.string().uuid(),
    decision: z.enum(['approve', 'request_changes']),
    feedback: z.string().trim().max(1500).optional(),
  })
  .strict();

export async function fundMilestoneAction(
  rawInput: unknown
): Promise<ActionResult<{ transactionId: string; status: string }>> {
  try {
    const parsed = fundMilestoneSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 'Datos de fondeo inválidos.');
    }

    const supabase = await createServerSupabaseClient();
    const user = await requireAuthenticatedUser(supabase);
    const admin = createAdminSupabaseClient();

    const { data: milestone, error: msErr } = await admin
      .from('milestones')
      .select('id, contract_id, amount_minor, status')
      .eq('id', parsed.data.milestoneId)
      .single();

    if (msErr || !milestone) {
      throw new DomainError('NOT_FOUND', 'Hito no encontrado.');
    }
    if (milestone.status !== 'pending') {
      throw new DomainError(
        'CONFLICT_STATE',
        'El hito no está pendiente de fondeo.'
      );
    }

    const adapter =
      parsed.data.provider === 'mock'
        ? new MockPaymentAdapter()
        : new BoliviaQRTransferAdapter();

    const { data: tx, error: txErr } = await admin
      .from('payment_transactions')
      .insert({
        contract_id: milestone.contract_id,
        milestone_id: milestone.id,
        actor_profile_id: user.id,
        provider: parsed.data.provider,
        idempotency_key: parsed.data.idempotencyKey,
        direction: 'inbound_funding',
        amount_minor: milestone.amount_minor,
        currency_code: 'USD',
        proof_storage_path: parsed.data.proofStoragePath ?? null,
        status: 'initiated',
      })
      .select('id')
      .single();

    if (txErr || !tx) {
      throw new DomainError(
        'CONFLICT_STATE',
        'No se pudo iniciar la transacción.'
      );
    }

    const intent = await adapter.createFundingIntent({
      transactionId: tx.id,
      milestoneId: milestone.id,
      amountMinorUnits: milestone.amount_minor,
      currency: 'USD',
      payerEmail: user.email ?? '',
      idempotencyKey: parsed.data.idempotencyKey,
    });

    if (intent.status === 'succeeded') {
      await admin.rpc('confirm_milestone_funding', {
        p_transaction_id: tx.id,
        p_provider_tx_ref: intent.providerTxRef,
        p_actor_id: user.id,
      });
    } else {
      await admin
        .from('payment_transactions')
        .update({
          status: intent.status,
          provider_tx_ref: intent.providerTxRef,
          local_amount_minor: intent.qrInstructions?.localAmountMinor ?? null,
          local_currency_code: intent.qrInstructions?.localCurrency ?? null,
          exchange_rate_micros:
            intent.qrInstructions?.exchangeRateMicros ?? null,
        })
        .eq('id', tx.id);
    }

    revalidatePath(`/contracts/${milestone.contract_id}`);
    return { ok: true, data: { transactionId: tx.id, status: intent.status } };
  } catch (err) {
    return toActionError(err);
  }
}

export async function reviewMilestoneAction(
  rawInput: unknown
): Promise<ActionResult<{ milestoneId: string; status: string }>> {
  try {
    const parsed = reviewMilestoneSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 'Datos de revisión inválidos.');
    }

    const supabase = await createServerSupabaseClient();
    const user = await requireAuthenticatedUser(supabase);
    const admin = createAdminSupabaseClient();

    const { data: milestone, error } = await admin
      .from('milestones')
      .select('id, contract_id, status')
      .eq('id', parsed.data.milestoneId)
      .single();

    if (error || !milestone) {
      throw new DomainError('NOT_FOUND', 'Hito no encontrado.');
    }

    const targetStatus: MilestoneStatus =
      parsed.data.decision === 'approve' ? 'approved' : 'changes_requested';

    assertMilestoneTransition(
      milestone.status as MilestoneStatus,
      targetStatus
    );

    await admin
      .from('milestones')
      .update({
        status: targetStatus,
        approved_at:
          targetStatus === 'approved' ? new Date().toISOString() : null,
      })
      .eq('id', milestone.id);

    if (targetStatus === 'approved') {
      await admin.rpc('release_milestone_funds', {
        p_milestone_id: milestone.id,
        p_actor_id: user.id,
        p_idempotency_key: `release_${milestone.id}`,
      });
    }

    revalidatePath(`/contracts/${milestone.contract_id}`);
    return {
      ok: true,
      data: { milestoneId: milestone.id, status: targetStatus },
    };
  } catch (err) {
    return toActionError(err);
  }
}
