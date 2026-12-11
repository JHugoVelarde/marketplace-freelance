-- 1. Función transaccional para reseña verificada doble ciego
CREATE OR REPLACE FUNCTION public.submit_blind_review(
  p_contract_id UUID,
  p_reviewer_id UUID,
  p_rating SMALLINT,
  p_comment TEXT
)
RETURNS TABLE (review_id UUID, published_now BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_contract contracts%ROWTYPE;
  v_reviewee_id UUID;
  v_is_client BOOLEAN := FALSE;
  v_review_id UUID;
  v_count INT;
BEGIN
  SELECT * INTO v_contract FROM contracts WHERE id = p_contract_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND:Contrato no encontrado';
  END IF;

  IF v_contract.status <> 'completed' THEN
    RAISE EXCEPTION 'CONFLICT_STATE:Solo se puede calificar cuando el contrato está completed';
  END IF;

  IF v_contract.freelancer_id = p_reviewer_id THEN
    v_reviewee_id := COALESCE(
      v_contract.client_profile_id,
      (SELECT created_by FROM organizations WHERE id = v_contract.organization_id)
    );
  ELSIF v_contract.client_profile_id = p_reviewer_id OR (
    v_contract.organization_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM organization_members
      WHERE organization_id = v_contract.organization_id
        AND profile_id = p_reviewer_id
        AND role IN ('owner', 'hiring_manager')
    )
  ) THEN
    v_is_client := TRUE;
    v_reviewee_id := v_contract.freelancer_id;
  ELSE
    RAISE EXCEPTION 'FORBIDDEN:No eres participante autorizado de este contrato';
  END IF;

  INSERT INTO reviews (contract_id, reviewer_id, reviewee_id, rating, comment, is_published)
  VALUES (p_contract_id, p_reviewer_id, v_reviewee_id, p_rating, p_comment, FALSE)
  RETURNING id INTO v_review_id;

  SELECT COUNT(*) INTO v_count FROM reviews WHERE contract_id = p_contract_id;

  IF v_count >= 2 THEN
    UPDATE reviews
      SET is_published = TRUE, published_at = NOW()
      WHERE contract_id = p_contract_id AND is_published = FALSE;

    UPDATE freelancer_profiles fp
      SET
        rating_avg = COALESCE((
          SELECT ROUND(AVG(r.rating)::NUMERIC, 2)
          FROM reviews r
          WHERE r.reviewee_id = v_contract.freelancer_id AND r.is_published = TRUE
        ), 0.00),
        completed_contracts_count = (
          SELECT COUNT(*) FROM contracts c
          WHERE c.freelancer_id = v_contract.freelancer_id AND c.status = 'completed'
        ),
        updated_at = NOW()
      WHERE fp.profile_id = v_contract.freelancer_id;

    RETURN QUERY SELECT v_review_id, TRUE;
  ELSE
    RETURN QUERY SELECT v_review_id, FALSE;
  END IF;
END;
$$;

-- 2. Publicación automática de reseñas tras ventana de 14 días
CREATE OR REPLACE FUNCTION public.publish_expired_blind_reviews()
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_updated INT;
BEGIN
  WITH published AS (
    UPDATE reviews r
    SET is_published = TRUE, published_at = NOW()
    FROM contracts c
    WHERE r.contract_id = c.id
      AND r.is_published = FALSE
      AND c.completed_at IS NOT NULL
      AND c.completed_at <= NOW() - INTERVAL '14 days'
    RETURNING r.id
  )
  SELECT COUNT(*) INTO v_updated FROM published;

  RETURN v_updated;
END;
$$;
