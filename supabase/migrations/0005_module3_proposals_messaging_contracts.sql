-- 1. RLS para proposal_milestones (mismo aislamiento estricto que proposals)
CREATE POLICY "proposal_milestones_select_isolated"
  ON proposal_milestones FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM proposals pr
      JOIN projects p ON p.id = pr.project_id
      WHERE pr.id = proposal_milestones.proposal_id AND (
        pr.freelancer_id = auth.uid()
        OR p.client_profile_id = auth.uid()
        OR (p.organization_id IS NOT NULL AND is_org_member(p.organization_id))
        OR is_admin()
      )
    )
  );

-- 2. Función transaccional atómica: aceptar propuesta -> crear contrato + hitos + auditoría
CREATE OR REPLACE FUNCTION public.accept_proposal_create_contract(
  p_proposal_id UUID,
  p_actor_id UUID,
  p_client_fee_bps INT DEFAULT 0,
  p_freelancer_fee_bps INT DEFAULT 0
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_prop proposals%ROWTYPE;
  v_proj projects%ROWTYPE;
  v_gross_minor BIGINT;
  v_client_fee_minor BIGINT;
  v_freelancer_fee_minor BIGINT;
  v_net_payout_minor BIGINT;
  v_contract_id UUID;
BEGIN
  SELECT * INTO v_prop FROM proposals WHERE id = p_proposal_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND:Propuesta no encontrada';
  END IF;

  IF v_prop.status NOT IN ('submitted', 'shortlisted') THEN
    RAISE EXCEPTION 'CONFLICT_STATE:La propuesta no está en estado aceptable (%)', v_prop.status;
  END IF;

  SELECT * INTO v_proj FROM projects WHERE id = v_prop.project_id FOR UPDATE;
  IF v_proj.status NOT IN ('published', 'in_negotiation') THEN
    RAISE EXCEPTION 'CONFLICT_STATE:El proyecto no admite nuevas contrataciones (%)', v_proj.status;
  END IF;

  IF NOT (
    v_proj.client_profile_id = p_actor_id
    OR (v_proj.organization_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM organization_members
      WHERE organization_id = v_proj.organization_id
        AND profile_id = p_actor_id
        AND role IN ('owner', 'hiring_manager')
    ))
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN:No autorizado para aceptar propuestas en este proyecto';
  END IF;

  SELECT COALESCE(SUM(amount_minor), 0) INTO v_gross_minor
  FROM proposal_milestones
  WHERE proposal_id = p_proposal_id;

  IF v_gross_minor <= 0 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR:La propuesta no tiene hitos válidos';
  END IF;

  v_client_fee_minor := ROUND((v_gross_minor::NUMERIC * p_client_fee_bps) / 10000);
  v_freelancer_fee_minor := ROUND((v_gross_minor::NUMERIC * p_freelancer_fee_bps) / 10000);
  v_net_payout_minor := v_gross_minor - v_freelancer_fee_minor;

  UPDATE proposals SET status = 'accepted', updated_at = NOW() WHERE id = p_proposal_id;
  UPDATE proposals
    SET status = 'rejected', updated_at = NOW()
    WHERE project_id = v_proj.id AND id <> p_proposal_id AND status IN ('submitted', 'shortlisted');

  UPDATE projects SET status = 'contracted', updated_at = NOW() WHERE id = v_proj.id;

  INSERT INTO contracts (
    project_id, proposal_id, client_profile_id, organization_id, freelancer_id,
    gross_amount_minor, client_fee_bps, freelancer_fee_bps,
    client_fee_minor, freelancer_fee_minor, net_payout_minor,
    currency_code, status
  )
  VALUES (
    v_proj.id, v_prop.id, v_proj.client_profile_id, v_proj.organization_id, v_prop.freelancer_id,
    v_gross_minor, p_client_fee_bps, p_freelancer_fee_bps,
    v_client_fee_minor, v_freelancer_fee_minor, v_net_payout_minor,
    v_prop.currency_code, 'pending_funding'
  )
  RETURNING id INTO v_contract_id;

  INSERT INTO milestones (contract_id, position, title, description, amount_minor, currency_code, status)
  SELECT v_contract_id, position, title, description, amount_minor, v_prop.currency_code, 'pending'
  FROM proposal_milestones
  WHERE proposal_id = p_proposal_id
  ORDER BY position ASC;

  INSERT INTO conversations (contract_id) VALUES (v_contract_id);

  INSERT INTO audit_logs (actor_id, entity_type, entity_id, action, from_state, to_state, payload)
  VALUES (
    p_actor_id, 'contract', v_contract_id, 'proposal_accepted',
    'pending_funding', 'pending_funding',
    jsonb_build_object('proposal_id', p_proposal_id, 'gross_amount_minor', v_gross_minor)
  );

  RETURN v_contract_id;
END;
$$;
