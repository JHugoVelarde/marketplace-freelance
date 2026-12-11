-- 1. Trigger automático al registrar usuario en Supabase Auth
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (
    id,
    full_name,
    country_code,
    can_act_as_client,
    can_act_as_freelancer,
    active_role,
    email_verified
  )
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1)),
    COALESCE(NULLIF(NEW.raw_user_meta_data->>'country_code', ''), 'BO'),
    TRUE,
    FALSE,
    'client',
    NEW.email_confirmed_at IS NOT NULL
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- 2. Bloqueo de mutación directa de campos sensibles en profiles desde cliente
CREATE OR REPLACE FUNCTION public.prevent_sensitive_profile_updates()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF auth.role() <> 'service_role' THEN
    IF NEW.is_admin IS DISTINCT FROM OLD.is_admin
      OR NEW.identity_verified IS DISTINCT FROM OLD.identity_verified
      OR NEW.email_verified IS DISTINCT FROM OLD.email_verified THEN
      RAISE EXCEPTION 'No autorizado para modificar atributos verificados o administrativos';
    END IF;
  END IF;
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_sensitive_profile_fields ON public.profiles;
CREATE TRIGGER trg_protect_sensitive_profile_fields
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.prevent_sensitive_profile_updates();

-- 3. Política de creación de organizaciones + función atómica con rol owner
CREATE POLICY "orgs_authenticated_insert"
  ON organizations FOR INSERT
  WITH CHECK (created_by = auth.uid());

CREATE OR REPLACE FUNCTION public.create_organization_with_owner(
  p_legal_name TEXT,
  p_trade_name TEXT,
  p_tax_id TEXT,
  p_tax_id_type TEXT,
  p_country_code CHAR(2),
  p_billing_email TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_org_id UUID;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  INSERT INTO organizations (
    legal_name, trade_name, tax_id, tax_id_type, country_code, billing_email, created_by
  )
  VALUES (
    p_legal_name, NULLIF(p_trade_name, ''), p_tax_id, p_tax_id_type, UPPER(p_country_code), p_billing_email, v_uid
  )
  RETURNING id INTO v_org_id;

  INSERT INTO organization_members (organization_id, profile_id, role)
  VALUES (v_org_id, v_uid, 'owner');

  RETURN v_org_id;
END;
$$;
