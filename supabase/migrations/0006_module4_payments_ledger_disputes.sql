-- 1. Tabla de idempotencia para webhooks externos
CREATE TABLE IF NOT EXISTS webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider TEXT NOT NULL,
  external_event_id TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}',
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (provider, external_event_id)
);

ALTER TABLE webhook_events ENABLE ROW LEVEL SECURITY;

-- 2. Confirmación atómica de fondeo de hito + partida doble en ledger
CREATE OR REPLACE FUNCTION public.confirm_milestone_funding(
  p_transaction_id UUID,
  p_provider_tx_ref TEXT,
  p_actor_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tx payment_transactions%ROWTYPE;
  v_ms milestones%ROWTYPE;
  v_contract contracts%ROWTYPE;
BEGIN
  SELECT * INTO v_tx FROM payment_transactions WHERE id = p_transaction_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND:Transacción no encontrada';
  END IF;

  IF v_tx.status = 'succeeded' THEN
    RETURN;
  END IF;

  IF v_tx.status NOT IN ('initiated', 'pending_verification') THEN
    RAISE EXCEPTION 'CONFLICT_STATE:Transacción en estado no confirmable (%)', v_tx.status;
  END IF;

  SELECT * INTO v_ms FROM milestones WHERE id = v_tx.milestone_id FOR UPDATE;
  IF v_ms.status <> 'pending' THEN
    RAISE EXCEPTION 'CONFLICT_STATE:El hito no está pendiente de fondeo (%)', v_ms.status;
  END IF;

  SELECT * INTO v_contract FROM contracts WHERE id = v_tx.contract_id FOR UPDATE;

  UPDATE payment_transactions
    SET status = 'succeeded', provider_tx_ref = COALESCE(p_provider_tx_ref, provider_tx_ref), updated_at = NOW()
    WHERE id = v_tx.id;

  UPDATE milestones
    SET status = 'in_progress', funded_at = NOW()
    WHERE id = v_ms.id;

  IF v_contract.status = 'pending_funding' THEN
    UPDATE contracts SET status = 'active' WHERE id = v_contract.id;
  END IF;

  INSERT INTO ledger_entries (transaction_id, contract_id, milestone_id, account_type, entry_type, amount_minor, currency_code, idempotency_key)
  VALUES (v_tx.id, v_contract.id, v_ms.id, 'client_escrow', 'credit', v_tx.amount_minor, v_tx.currency_code, v_tx.idempotency_key);

  INSERT INTO audit_logs (actor_id, entity_type, entity_id, action, from_state, to_state, payload)
  VALUES (p_actor_id, 'milestone', v_ms.id, 'milestone_funded', 'pending', 'in_progress', jsonb_build_object('transaction_id', v_tx.id, 'amount_minor', v_tx.amount_minor));
END;
$$;

-- 3. Liberación atómica de hito aprobado -> saldo freelancer + cierre de contrato si aplica
CREATE OR REPLACE FUNCTION public.release_milestone_funds(
  p_milestone_id UUID,
  p_actor_id UUID,
  p_idempotency_key TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ms milestones%ROWTYPE;
  v_contract contracts%ROWTYPE;
  v_tx_id UUID;
  v_pending_count INT;
BEGIN
  SELECT * INTO v_ms FROM milestones WHERE id = p_milestone_id FOR UPDATE;
  IF NOT FOUND OR v_ms.status <> 'approved' THEN
    RAISE EXCEPTION 'CONFLICT_STATE:El hito debe estar aprobado para liberar fondos';
  END IF;

  SELECT * INTO v_contract FROM contracts WHERE id = v_ms.contract_id FOR UPDATE;

  INSERT INTO payment_transactions (
    contract_id, milestone_id, actor_profile_id, provider, idempotency_key,
    direction, amount_minor, currency_code, status
  )
  VALUES (
    v_contract.id, v_ms.id, p_actor_id, 'internal_ledger', p_idempotency_key,
    'outbound_payout', v_ms.amount_minor, v_ms.currency_code, 'succeeded'
  )
  RETURNING id INTO v_tx_id;

  INSERT INTO ledger_entries (transaction_id, contract_id, milestone_id, account_type, entry_type, amount_minor, currency_code, idempotency_key)
  VALUES
    (v_tx_id, v_contract.id, v_ms.id, 'client_escrow', 'debit', v_ms.amount_minor, v_ms.currency_code, p_idempotency_key),
    (v_tx_id, v_contract.id, v_ms.id, 'freelancer_payable', 'credit', v_ms.amount_minor, v_ms.currency_code, p_idempotency_key);

  UPDATE milestones SET status = 'released', released_at = NOW() WHERE id = v_ms.id;

  SELECT COUNT(*) INTO v_pending_count
  FROM milestones
  WHERE contract_id = v_contract.id AND status <> 'released';

  IF v_pending_count = 0 THEN
    UPDATE contracts SET status = 'completed', completed_at = NOW() WHERE id = v_contract.id;
    UPDATE projects SET status = 'completed', updated_at = NOW() WHERE id = v_contract.project_id;
  END IF;

  INSERT INTO audit_logs (actor_id, entity_type, entity_id, action, from_state, to_state, payload)
  VALUES (p_actor_id, 'milestone', v_ms.id, 'milestone_released', 'approved', 'released', jsonb_build_object('amount_minor', v_ms.amount_minor));
END;
$$;
