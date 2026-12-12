-- Módulo Billetera y Retiros de Freelancers

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'withdrawal_status_enum') THEN
    CREATE TYPE withdrawal_status_enum AS ENUM ('pending', 'processing', 'paid', 'rejected', 'cancelled');
  END IF;
END$$;

CREATE TABLE IF NOT EXISTS withdrawal_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  freelancer_id UUID NOT NULL REFERENCES profiles(id),
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  currency_code CHAR(3) NOT NULL DEFAULT 'USD',
  payout_method TEXT NOT NULL CHECK (payout_method IN ('bank_transfer_bo', 'qr_bolivia', 'bank_transfer_intl')),
  payout_details JSONB NOT NULL DEFAULT '{}',
  status withdrawal_status_enum NOT NULL DEFAULT 'pending',
  payout_reference TEXT,
  admin_notes TEXT,
  processed_by_admin_id UUID REFERENCES profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ
);

ALTER TABLE withdrawal_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "withdrawals_select_own_or_admin" ON withdrawal_requests;
CREATE POLICY "withdrawals_select_own_or_admin"
  ON withdrawal_requests FOR SELECT
  USING (freelancer_id = auth.uid() OR is_admin());

DROP POLICY IF EXISTS "withdrawals_insert_own" ON withdrawal_requests;
CREATE POLICY "withdrawals_insert_own"
  ON withdrawal_requests FOR INSERT
  WITH CHECK (freelancer_id = auth.uid());

DROP POLICY IF EXISTS "withdrawals_update_admin" ON withdrawal_requests;
CREATE POLICY "withdrawals_update_admin"
  ON withdrawal_requests FOR UPDATE
  USING (is_admin())
  WITH CHECK (is_admin());

CREATE INDEX IF NOT EXISTS idx_withdrawals_freelancer_status
  ON withdrawal_requests (freelancer_id, status, created_at DESC);

CREATE OR REPLACE FUNCTION public.request_freelancer_withdrawal(
  p_freelancer_id UUID,
  p_amount_minor BIGINT,
  p_payout_method TEXT,
  p_payout_details JSONB
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_earned BIGINT;
  v_committed BIGINT;
  v_available BIGINT;
  v_withdrawal_id UUID;
BEGIN
  IF p_amount_minor IS NULL OR p_amount_minor < 100 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR:El monto mínimo de retiro es $1.00 USD';
  END IF;

  -- Serializa solicitudes concurrentes del mismo freelancer
  PERFORM 1 FROM profiles WHERE id = p_freelancer_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND:Perfil no encontrado';
  END IF;

  SELECT COALESCE(SUM(le.amount_minor), 0) INTO v_earned
  FROM ledger_entries le
  JOIN contracts c ON c.id = le.contract_id
  WHERE c.freelancer_id = p_freelancer_id
    AND le.account_type = 'freelancer_payable'
    AND le.entry_type = 'credit';

  SELECT COALESCE(SUM(w.amount_minor), 0) INTO v_committed
  FROM withdrawal_requests w
  WHERE w.freelancer_id = p_freelancer_id
    AND w.status IN ('pending', 'processing', 'paid');

  v_available := v_earned - v_committed;

  IF p_amount_minor > v_available THEN
    RAISE EXCEPTION 'CONFLICT_STATE:Saldo disponible insuficiente para este retiro';
  END IF;

  INSERT INTO withdrawal_requests (
    freelancer_id, amount_minor, currency_code, payout_method, payout_details, status
  )
  VALUES (
    p_freelancer_id, p_amount_minor, 'USD', p_payout_method, p_payout_details, 'pending'
  )
  RETURNING id INTO v_withdrawal_id;

  INSERT INTO audit_logs (actor_id, entity_type, entity_id, action, from_state, to_state, payload)
  VALUES (
    p_freelancer_id, 'withdrawal_request', v_withdrawal_id, 'withdrawal_requested', NULL, 'pending',
    jsonb_build_object('amount_minor', p_amount_minor, 'payout_method', p_payout_method)
  );

  RETURN v_withdrawal_id;
END;
$$;
