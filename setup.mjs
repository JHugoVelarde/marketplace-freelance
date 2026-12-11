#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const files = [
  {
    path: "supabase/migrations/0001_initial_schema.sql",
    content: `-- Extensiones requeridas
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "unaccent";

-- ==========================================
-- 1. ENUMS DE ESTADOS Y ROLES
-- ==========================================
CREATE TYPE active_role_enum AS ENUM ('client', 'freelancer');
CREATE TYPE org_role_enum AS ENUM ('owner', 'hiring_manager', 'finance_viewer');
CREATE TYPE project_modality_enum AS ENUM ('fixed_price', 'milestones');
CREATE TYPE project_status_enum AS ENUM ('draft', 'published', 'in_negotiation', 'contracted', 'completed', 'disputed', 'cancelled', 'expired');
CREATE TYPE proposal_status_enum AS ENUM ('submitted', 'shortlisted', 'accepted', 'rejected', 'withdrawn');
CREATE TYPE contract_status_enum AS ENUM ('pending_funding', 'active', 'completed', 'disputed', 'cancelled', 'refunded', 'partially_refunded');
CREATE TYPE milestone_status_enum AS ENUM ('pending', 'funded', 'in_progress', 'submitted_for_review', 'changes_requested', 'approved', 'released', 'disputed', 'refunded', 'partially_refunded');
CREATE TYPE payment_direction_enum AS ENUM ('inbound_funding', 'outbound_payout', 'refund');
CREATE TYPE payment_status_enum AS ENUM ('initiated', 'pending_verification', 'succeeded', 'failed', 'cancelled', 'refunded');
CREATE TYPE ledger_account_enum AS ENUM ('client_escrow', 'platform_fee', 'freelancer_payable', 'refund_pool');
CREATE TYPE ledger_entry_type_enum AS ENUM ('debit', 'credit');
CREATE TYPE dispute_status_enum AS ENUM ('open', 'under_review', 'resolved_release', 'resolved_refund', 'resolved_split', 'closed');

-- ==========================================
-- 2. IDENTIDAD DUAL Y EMPRESAS
-- ==========================================
CREATE TABLE profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  avatar_url TEXT,
  country_code CHAR(2) NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'America/La_Paz',
  can_act_as_client BOOLEAN NOT NULL DEFAULT TRUE,
  can_act_as_freelancer BOOLEAN NOT NULL DEFAULT FALSE,
  active_role active_role_enum NOT NULL DEFAULT 'client',
  is_admin BOOLEAN NOT NULL DEFAULT FALSE,
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  identity_verified BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE freelancer_profiles (
  profile_id UUID PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  headline TEXT NOT NULL,
  bio TEXT NOT NULL,
  hourly_ref_minor BIGINT CHECK (hourly_ref_minor >= 0),
  currency_code CHAR(3) NOT NULL DEFAULT 'USD',
  availability_status TEXT NOT NULL DEFAULT 'available' CHECK (availability_status IN ('available', 'busy', 'unavailable')),
  portfolio_urls TEXT[] NOT NULL DEFAULT '{}',
  rating_avg NUMERIC(3,2) NOT NULL DEFAULT 0.00,
  completed_contracts_count INT NOT NULL DEFAULT 0,
  search_vector TSVECTOR GENERATED ALWAYS AS (
    to_tsvector('spanish', coalesce(headline, '') || ' ' || coalesce(bio, ''))
  ) STORED,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE organizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  legal_name TEXT NOT NULL,
  trade_name TEXT,
  tax_id TEXT NOT NULL,
  tax_id_type TEXT NOT NULL,
  country_code CHAR(2) NOT NULL,
  billing_email TEXT NOT NULL,
  tax_id_verified BOOLEAN NOT NULL DEFAULT FALSE,
  created_by UUID NOT NULL REFERENCES profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE organization_members (
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  profile_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  role org_role_enum NOT NULL DEFAULT 'hiring_manager',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, profile_id)
);

-- ==========================================
-- 3. TAXONOMÍA DE CATEGORÍAS Y HABILIDADES
-- ==========================================
CREATE TABLE categories (
  id SMALLINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE skills (
  id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  category_id SMALLINT NOT NULL REFERENCES categories(id),
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL
);

CREATE TABLE freelancer_skills (
  freelancer_id UUID NOT NULL REFERENCES freelancer_profiles(profile_id) ON DELETE CASCADE,
  skill_id INT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
  PRIMARY KEY (freelancer_id, skill_id)
);

-- ==========================================
-- 4. PROYECTOS Y PROPUESTAS
-- ==========================================
CREATE TABLE projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_profile_id UUID REFERENCES profiles(id),
  organization_id UUID REFERENCES organizations(id),
  created_by_profile_id UUID NOT NULL REFERENCES profiles(id),
  category_id SMALLINT NOT NULL REFERENCES categories(id),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  modality project_modality_enum NOT NULL,
  budget_min_minor BIGINT NOT NULL CHECK (budget_min_minor > 0),
  budget_max_minor BIGINT NOT NULL CHECK (budget_max_minor >= budget_min_minor),
  currency_code CHAR(3) NOT NULL DEFAULT 'USD',
  status project_status_enum NOT NULL DEFAULT 'draft',
  search_vector TSVECTOR GENERATED ALWAYS AS (
    to_tsvector('spanish', coalesce(title, '') || ' ' || coalesce(description, ''))
  ) STORED,
  published_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_project_owner_exclusive CHECK (
    (client_profile_id IS NOT NULL AND organization_id IS NULL) OR
    (client_profile_id IS NULL AND organization_id IS NOT NULL)
  )
);

CREATE TABLE project_skills (
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  skill_id INT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
  PRIMARY KEY (project_id, skill_id)
);

CREATE TABLE proposals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  freelancer_id UUID NOT NULL REFERENCES freelancer_profiles(profile_id),
  cover_letter TEXT NOT NULL,
  proposed_total_minor BIGINT NOT NULL CHECK (proposed_total_minor > 0),
  currency_code CHAR(3) NOT NULL DEFAULT 'USD',
  estimated_days INT NOT NULL CHECK (estimated_days > 0),
  status proposal_status_enum NOT NULL DEFAULT 'submitted',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, freelancer_id)
);

CREATE TABLE proposal_milestones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  proposal_id UUID NOT NULL REFERENCES proposals(id) ON DELETE CASCADE,
  position SMALLINT NOT NULL CHECK (position > 0),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  due_days INT NOT NULL CHECK (due_days > 0),
  UNIQUE (proposal_id, position)
);

-- ==========================================
-- 5. CONTRATOS, HITOS, PAGOS Y LEDGER
-- ==========================================
CREATE TABLE contracts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id),
  proposal_id UUID UNIQUE NOT NULL REFERENCES proposals(id),
  client_profile_id UUID REFERENCES profiles(id),
  organization_id UUID REFERENCES organizations(id),
  freelancer_id UUID NOT NULL REFERENCES freelancer_profiles(profile_id),
  gross_amount_minor BIGINT NOT NULL CHECK (gross_amount_minor > 0),
  client_fee_bps INT NOT NULL DEFAULT 0 CHECK (client_fee_bps >= 0),
  freelancer_fee_bps INT NOT NULL DEFAULT 0 CHECK (freelancer_fee_bps >= 0),
  client_fee_minor BIGINT NOT NULL DEFAULT 0 CHECK (client_fee_minor >= 0),
  freelancer_fee_minor BIGINT NOT NULL DEFAULT 0 CHECK (freelancer_fee_minor >= 0),
  net_payout_minor BIGINT NOT NULL CHECK (net_payout_minor >= 0),
  currency_code CHAR(3) NOT NULL DEFAULT 'USD',
  status contract_status_enum NOT NULL DEFAULT 'pending_funding',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  CONSTRAINT chk_contract_owner_exclusive CHECK (
    (client_profile_id IS NOT NULL AND organization_id IS NULL) OR
    (client_profile_id IS NULL AND organization_id IS NOT NULL)
  )
);

CREATE TABLE milestones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id UUID NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  position SMALLINT NOT NULL CHECK (position > 0),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  currency_code CHAR(3) NOT NULL DEFAULT 'USD',
  status milestone_status_enum NOT NULL DEFAULT 'pending',
  deliverable_notes TEXT,
  deliverable_paths TEXT[] NOT NULL DEFAULT '{}',
  due_at TIMESTAMPTZ,
  funded_at TIMESTAMPTZ,
  submitted_at TIMESTAMPTZ,
  approved_at TIMESTAMPTZ,
  released_at TIMESTAMPTZ,
  UNIQUE (contract_id, position)
);

CREATE TABLE payment_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id UUID NOT NULL REFERENCES contracts(id),
  milestone_id UUID REFERENCES milestones(id),
  actor_profile_id UUID NOT NULL REFERENCES profiles(id),
  provider TEXT NOT NULL,
  provider_tx_ref TEXT,
  idempotency_key TEXT UNIQUE NOT NULL,
  direction payment_direction_enum NOT NULL,
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  currency_code CHAR(3) NOT NULL DEFAULT 'USD',
  local_amount_minor BIGINT,
  local_currency_code CHAR(3),
  exchange_rate_micros BIGINT,
  proof_storage_path TEXT,
  status payment_status_enum NOT NULL DEFAULT 'initiated',
  metadata JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE ledger_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id UUID NOT NULL REFERENCES payment_transactions(id),
  contract_id UUID NOT NULL REFERENCES contracts(id),
  milestone_id UUID REFERENCES milestones(id),
  account_type ledger_account_enum NOT NULL,
  entry_type ledger_entry_type_enum NOT NULL,
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  currency_code CHAR(3) NOT NULL DEFAULT 'USD',
  idempotency_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (idempotency_key, account_type, entry_type)
);

CREATE TABLE disputes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id UUID NOT NULL REFERENCES contracts(id),
  milestone_id UUID NOT NULL REFERENCES milestones(id),
  opened_by_profile_id UUID NOT NULL REFERENCES profiles(id),
  reason TEXT NOT NULL,
  status dispute_status_enum NOT NULL DEFAULT 'open',
  freelancer_award_minor BIGINT DEFAULT 0 CHECK (freelancer_award_minor >= 0),
  client_refund_minor BIGINT DEFAULT 0 CHECK (client_refund_minor >= 0),
  resolution_summary TEXT,
  resolved_by_admin_id UUID REFERENCES profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

-- ==========================================
-- 6. MENSAJERÍA, RESEÑAS, NOTIFICACIONES Y AUDITORÍA
-- ==========================================
CREATE TABLE conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  proposal_id UUID UNIQUE REFERENCES proposals(id) ON DELETE CASCADE,
  contract_id UUID UNIQUE REFERENCES contracts(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_conversation_context CHECK (
    (proposal_id IS NOT NULL AND contract_id IS NULL) OR
    (proposal_id IS NULL AND contract_id IS NOT NULL)
  )
);

CREATE TABLE messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES profiles(id),
  body TEXT NOT NULL,
  has_blocked_contact_info BOOLEAN NOT NULL DEFAULT FALSE,
  attachment_paths TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id UUID NOT NULL REFERENCES contracts(id),
  reviewer_id UUID NOT NULL REFERENCES profiles(id),
  reviewee_id UUID NOT NULL REFERENCES profiles(id),
  rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment TEXT NOT NULL,
  is_published BOOLEAN NOT NULL DEFAULT FALSE,
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (contract_id, reviewer_id),
  CHECK (reviewer_id <> reviewee_id)
);

CREATE TABLE notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id UUID NOT NULL,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES profiles(id),
  entity_type TEXT NOT NULL,
  entity_id UUID NOT NULL,
  action TEXT NOT NULL,
  from_state TEXT,
  to_state TEXT,
  payload JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ==========================================
-- 7. ÍNDICES DE BÚSQUEDA, MATCHING Y CONSULTAS FRECUENTES
-- ==========================================
CREATE INDEX idx_projects_search ON projects USING GIN (search_vector);
CREATE INDEX idx_projects_filter ON projects (status, category_id, budget_min_minor, budget_max_minor, created_at DESC);
CREATE INDEX idx_freelancers_search ON freelancer_profiles USING GIN (search_vector);
CREATE INDEX idx_freelancers_rating ON freelancer_profiles (availability_status, rating_avg DESC);
CREATE INDEX idx_proposals_project_status ON proposals (project_id, status, created_at DESC);
CREATE INDEX idx_milestones_contract ON milestones (contract_id, position);
CREATE INDEX idx_payment_tx_contract ON payment_transactions (contract_id, status, created_at DESC);
CREATE INDEX idx_messages_conversation ON messages (conversation_id, created_at ASC);
CREATE INDEX idx_notifications_unread ON notifications (recipient_id, created_at DESC) WHERE read_at IS NULL;
`,
  },
  {
    path: "supabase/migrations/0002_rls_policies.sql",
    content: `-- Restricción física: máximo 1 propuesta aceptada por proyecto
CREATE UNIQUE INDEX idx_one_accepted_proposal_per_project
  ON proposals (project_id)
  WHERE status = 'accepted';

-- Activar RLS en el 100% de tablas
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE freelancer_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE organization_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE skills ENABLE ROW LEVEL SECURITY;
ALTER TABLE freelancer_skills ENABLE ROW LEVEL SECURITY;
ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_skills ENABLE ROW LEVEL SECURITY;
ALTER TABLE proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE proposal_milestones ENABLE ROW LEVEL SECURITY;
ALTER TABLE contracts ENABLE ROW LEVEL SECURITY;
ALTER TABLE milestones ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE ledger_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE disputes ENABLE ROW LEVEL SECURITY;
ALTER TABLE conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;

-- Funciones auxiliares de autorización
CREATE OR REPLACE FUNCTION is_admin()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE((SELECT is_admin FROM profiles WHERE id = auth.uid()), FALSE);
$$;

CREATE OR REPLACE FUNCTION is_org_member(p_org_id UUID, p_roles org_role_enum[] DEFAULT ARRAY['owner','hiring_manager','finance_viewer']::org_role_enum[])
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM organization_members
    WHERE organization_id = p_org_id
      AND profile_id = auth.uid()
      AND role = ANY(p_roles)
  );
$$;

CREATE OR REPLACE FUNCTION is_contract_participant(p_contract_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM contracts c
    WHERE c.id = p_contract_id AND (
      c.freelancer_id = auth.uid()
      OR c.client_profile_id = auth.uid()
      OR (c.organization_id IS NOT NULL AND is_org_member(c.organization_id))
    )
  );
$$;

-- Perfiles y taxonomía
CREATE POLICY "profiles_select_authenticated" ON profiles FOR SELECT USING (auth.role() = 'authenticated');
CREATE POLICY "profiles_update_own" ON profiles FOR UPDATE USING (id = auth.uid()) WITH CHECK (id = auth.uid());

CREATE POLICY "freelancer_profiles_public_read" ON freelancer_profiles FOR SELECT USING (TRUE);
CREATE POLICY "freelancer_profiles_own_write" ON freelancer_profiles FOR ALL USING (profile_id = auth.uid()) WITH CHECK (profile_id = auth.uid());

CREATE POLICY "categories_public_read" ON categories FOR SELECT USING (TRUE);
CREATE POLICY "skills_public_read" ON skills FOR SELECT USING (TRUE);

-- Organizaciones
CREATE POLICY "orgs_member_read" ON organizations FOR SELECT USING (is_org_member(id) OR is_admin());
CREATE POLICY "orgs_owner_update" ON organizations FOR UPDATE USING (is_org_member(id, ARRAY['owner']::org_role_enum[])) WITH CHECK (is_org_member(id, ARRAY['owner']::org_role_enum[]));
CREATE POLICY "org_members_read" ON organization_members FOR SELECT USING (is_org_member(organization_id) OR is_admin());

-- Proyectos (públicos si published; privados si draft/cancelled)
CREATE POLICY "projects_read" ON projects FOR SELECT USING (
  status IN ('published', 'in_negotiation', 'contracted', 'completed')
  OR client_profile_id = auth.uid()
  OR (organization_id IS NOT NULL AND is_org_member(organization_id))
  OR is_admin()
);
CREATE POLICY "projects_insert_owner" ON projects FOR INSERT WITH CHECK (
  created_by_profile_id = auth.uid() AND (
    client_profile_id = auth.uid()
    OR (organization_id IS NOT NULL AND is_org_member(organization_id, ARRAY['owner','hiring_manager']::org_role_enum[]))
  )
);
CREATE POLICY "projects_update_owner" ON projects FOR UPDATE USING (
  client_profile_id = auth.uid()
  OR (organization_id IS NOT NULL AND is_org_member(organization_id, ARRAY['owner','hiring_manager']::org_role_enum[]))
);

-- Propuestas (aislamiento estricto: un freelancer NO ve propuestas de otros)
CREATE POLICY "proposals_select_isolated" ON proposals FOR SELECT USING (
  freelancer_id = auth.uid()
  OR is_admin()
  OR EXISTS (
    SELECT 1 FROM projects p
    WHERE p.id = proposals.project_id AND (
      p.client_profile_id = auth.uid()
      OR (p.organization_id IS NOT NULL AND is_org_member(p.organization_id))
    )
  )
);
CREATE POLICY "proposals_insert_freelancer" ON proposals FOR INSERT WITH CHECK (
  freelancer_id = auth.uid()
  AND NOT EXISTS (
    SELECT 1 FROM projects p WHERE p.id = proposals.project_id AND (
      p.client_profile_id = auth.uid()
      OR (p.organization_id IS NOT NULL AND is_org_member(p.organization_id))
    )
  )
);

-- Contratos, hitos, pagos, ledger y disputas (mutaciones críticas solo server-side)
CREATE POLICY "contracts_select_participant" ON contracts FOR SELECT USING (is_contract_participant(id) OR is_admin());
CREATE POLICY "milestones_select_participant" ON milestones FOR SELECT USING (is_contract_participant(contract_id) OR is_admin());
CREATE POLICY "payment_tx_select_participant" ON payment_transactions FOR SELECT USING (is_contract_participant(contract_id) OR is_admin());
CREATE POLICY "ledger_select_participant" ON ledger_entries FOR SELECT USING (is_contract_participant(contract_id) OR is_admin());
CREATE POLICY "disputes_select_participant" ON disputes FOR SELECT USING (is_contract_participant(contract_id) OR is_admin());

-- Mensajería ligada a contexto
CREATE POLICY "conversations_select_participant" ON conversations FOR SELECT USING (
  is_admin()
  OR (contract_id IS NOT NULL AND is_contract_participant(contract_id))
  OR (proposal_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM proposals pr
    JOIN projects p ON p.id = pr.project_id
    WHERE pr.id = conversations.proposal_id AND (
      pr.freelancer_id = auth.uid()
      OR p.client_profile_id = auth.uid()
      OR (p.organization_id IS NOT NULL AND is_org_member(p.organization_id))
    )
  ))
);
CREATE POLICY "messages_select_conversation" ON messages FOR SELECT USING (
  EXISTS (SELECT 1 FROM conversations c WHERE c.id = messages.conversation_id)
);

-- Reseñas y notificaciones
CREATE POLICY "reviews_select" ON reviews FOR SELECT USING (is_published = TRUE OR reviewer_id = auth.uid() OR is_admin());
CREATE POLICY "notifications_own" ON notifications FOR ALL USING (recipient_id = auth.uid()) WITH CHECK (recipient_id = auth.uid());
CREATE POLICY "audit_logs_admin_only" ON audit_logs FOR SELECT USING (is_admin());
`,
  },
  {
    path: "supabase/migrations/0003_module1_auth_profiles_orgs.sql",
    content: `-- 1. Trigger automático al registrar usuario en Supabase Auth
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
`,
  },
  {
    path: "supabase/migrations/0004_module2_projects_taxonomy.sql",
    content: `-- 1. Políticas RLS complementarias para project_skills y freelancer_skills
CREATE POLICY "project_skills_public_read"
  ON project_skills FOR SELECT USING (TRUE);

CREATE POLICY "project_skills_owner_write"
  ON project_skills FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM projects p
      WHERE p.id = project_skills.project_id AND (
        p.client_profile_id = auth.uid()
        OR (p.organization_id IS NOT NULL AND is_org_member(p.organization_id, ARRAY['owner','hiring_manager']::org_role_enum[]))
      )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM projects p
      WHERE p.id = project_skills.project_id AND (
        p.client_profile_id = auth.uid()
        OR (p.organization_id IS NOT NULL AND is_org_member(p.organization_id, ARRAY['owner','hiring_manager']::org_role_enum[]))
      )
    )
  );

CREATE POLICY "freelancer_skills_public_read"
  ON freelancer_skills FOR SELECT USING (TRUE);

CREATE POLICY "freelancer_skills_own_write"
  ON freelancer_skills FOR ALL
  USING (freelancer_id = auth.uid())
  WITH CHECK (freelancer_id = auth.uid());

-- 2. Índice GIN adicional para joins rápidos por skill_id
CREATE INDEX IF NOT EXISTS idx_project_skills_skill ON project_skills (skill_id, project_id);

-- 3. Seed idempotente de categorías y habilidades iniciales
INSERT INTO categories (slug, name) VALUES
  ('desarrollo-web', 'Desarrollo Web y Apps'),
  ('diseno-ux', 'Diseño UI/UX y Producto'),
  ('ia-automatizacion', 'IA y Automatización'),
  ('marketing-contenido', 'Marketing y Contenido'),
  ('datos-finanzas', 'Datos y Finanzas')
ON CONFLICT (slug) DO NOTHING;

INSERT INTO skills (category_id, slug, name)
SELECT c.id, s.slug, s.name
FROM (VALUES
  ('desarrollo-web', 'nextjs', 'Next.js'),
  ('desarrollo-web', 'typescript', 'TypeScript'),
  ('desarrollo-web', 'postgresql', 'PostgreSQL'),
  ('desarrollo-web', 'supabase', 'Supabase'),
  ('diseno-ux', 'figma', 'Figma'),
  ('diseno-ux', 'design-systems', 'Design Systems'),
  ('ia-automatizacion', 'n8n', 'n8n / Make'),
  ('ia-automatizacion', 'agentes-ia', 'Agentes de IA'),
  ('marketing-contenido', 'seo-tecnico', 'SEO Técnico'),
  ('datos-finanzas', 'power-bi', 'Power BI / SQL')
) AS s(cat_slug, slug, name)
JOIN categories c ON c.slug = s.cat_slug
ON CONFLICT (slug) DO NOTHING;

-- 4. Función indexada de búsqueda y matching con paginación por cursor
CREATE OR REPLACE FUNCTION public.search_published_projects(
  p_query TEXT DEFAULT NULL,
  p_category_id SMALLINT DEFAULT NULL,
  p_modality project_modality_enum DEFAULT NULL,
  p_min_budget_minor BIGINT DEFAULT NULL,
  p_skill_ids INT[] DEFAULT NULL,
  p_cursor TIMESTAMPTZ DEFAULT NULL,
  p_limit INT DEFAULT 20
)
RETURNS TABLE (
  id UUID,
  title TEXT,
  description TEXT,
  modality project_modality_enum,
  budget_min_minor BIGINT,
  budget_max_minor BIGINT,
  currency_code CHAR(3),
  category_id SMALLINT,
  published_at TIMESTAMPTZ,
  rank REAL
)
LANGUAGE sql STABLE
AS $$
  SELECT
    p.id,
    p.title,
    LEFT(p.description, 240) AS description,
    p.modality,
    p.budget_min_minor,
    p.budget_max_minor,
    p.currency_code,
    p.category_id,
    p.published_at,
    CASE
      WHEN NULLIF(TRIM(p_query), '') IS NOT NULL
      THEN ts_rank(p.search_vector, plainto_tsquery('spanish', p_query))
      ELSE 0::REAL
    END AS rank
  FROM projects p
  WHERE p.status = 'published'
    AND (p_category_id IS NULL OR p.category_id = p_category_id)
    AND (p_modality IS NULL OR p.modality = p_modality)
    AND (p_min_budget_minor IS NULL OR p.budget_max_minor >= p_min_budget_minor)
    AND (p_cursor IS NULL OR p.published_at < p_cursor)
    AND (
      NULLIF(TRIM(p_query), '') IS NULL
      OR p.search_vector @@ plainto_tsquery('spanish', p_query)
    )
    AND (
      p_skill_ids IS NULL
      OR cardinality(p_skill_ids) = 0
      OR EXISTS (
        SELECT 1 FROM project_skills ps
        WHERE ps.project_id = p.id AND ps.skill_id = ANY(p_skill_ids)
      )
    )
  ORDER BY rank DESC, p.published_at DESC
  LIMIT LEAST(GREATEST(p_limit, 1), 50);
$$;
`,
  },
  {
    path: "supabase/migrations/0005_module3_proposals_messaging_contracts.sql",
    content: `-- 1. RLS para proposal_milestones (mismo aislamiento estricto que proposals)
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
`,
  },
  {
    path: "supabase/migrations/0006_module4_payments_ledger_disputes.sql",
    content: `-- 1. Tabla de idempotencia para webhooks externos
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
`,
  },
  {
    path: "supabase/migrations/0007_module5_reviews_notifications_admin.sql",
    content: `-- 1. Función transaccional para reseña verificada doble ciego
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
`,
  },
  {
    path: ".env.example",
    content: `# Públicas (seguras para el navegador)
NEXT_PUBLIC_SUPABASE_URL=https://<tu-proyecto>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon-key>
NEXT_PUBLIC_APP_URL=https://tu-dominio.com

# Privadas (EXCLUSIVAS de servidor — NUNCA usar prefijo NEXT_PUBLIC_)
SUPABASE_SERVICE_ROLE_KEY=<service-role-key>
MOCK_WEBHOOK_SECRET=<secreto-hmac-webhook>
BOLIVIA_EXCHANGE_RATE_MICROS=6960000
RESEND_API_KEY=<resend-api-key>
EMAIL_FROM=no-reply@tu-dominio.com
`,
  },
  {
    path: "src/lib/errors.ts",
    content: `export type ErrorCode =
  | "BAD_REQUEST"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT_STATE"
  | "VALIDATION_ERROR"
  | "INTERNAL_ERROR";

export type ActionResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      error: {
        code: ErrorCode;
        message: string;
        fieldErrors?: Record<string, string[]>;
      };
    };

export class DomainError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly fieldErrors?: Record<string, string[]>
  ) {
    super(message);
  }
}

export function toActionError(err: unknown): ActionResult<never> {
  if (err instanceof DomainError) {
    return {
      ok: false,
      error: { code: err.code, message: err.message, fieldErrors: err.fieldErrors },
    };
  }
  return {
    ok: false,
    error: { code: "INTERNAL_ERROR", message: "Ocurrió un error inesperado. Intenta nuevamente." },
  };
}
`,
  },
  {
    path: "src/lib/money.ts",
    content: `export function calculateContractAmounts(
  grossAmountMinor: number,
  clientFeeBps = 0,
  freelancerFeeBps = 0
) {
  if (!Number.isInteger(grossAmountMinor) || grossAmountMinor <= 0) {
    throw new Error("El monto bruto debe ser un entero positivo en centavos.");
  }
  const clientFeeMinor = Math.round((grossAmountMinor * clientFeeBps) / 10000);
  const freelancerFeeMinor = Math.round((grossAmountMinor * freelancerFeeBps) / 10000);
  const netPayoutMinor = grossAmountMinor - freelancerFeeMinor;
  const totalClientChargeMinor = grossAmountMinor + clientFeeMinor;

  return {
    grossAmountMinor,
    clientFeeMinor,
    freelancerFeeMinor,
    netPayoutMinor,
    totalClientChargeMinor,
  };
}
`,
  },
  {
    path: "src/lib/state-machine.ts",
    content: `import { DomainError } from "./errors";

export type ProjectStatus =
  | "draft"
  | "published"
  | "in_negotiation"
  | "contracted"
  | "completed"
  | "disputed"
  | "cancelled"
  | "expired";

const PROJECT_TRANSITIONS: Record<ProjectStatus, readonly ProjectStatus[]> = {
  draft: ["published", "cancelled"],
  published: ["in_negotiation", "contracted", "cancelled", "expired"],
  in_negotiation: ["contracted", "published", "cancelled"],
  contracted: ["completed", "disputed", "cancelled"],
  disputed: ["completed", "cancelled"],
  completed: [],
  cancelled: [],
  expired: [],
};

export function assertProjectTransition(from: ProjectStatus, to: ProjectStatus) {
  if (!PROJECT_TRANSITIONS[from].includes(to)) {
    throw new DomainError(
      "CONFLICT_STATE",
      \`Transición de proyecto inválida: \${from} -> \${to}\`
    );
  }
}

export type ProposalStatus = "submitted" | "shortlisted" | "accepted" | "rejected" | "withdrawn";

const PROPOSAL_TRANSITIONS: Record<ProposalStatus, readonly ProposalStatus[]> = {
  submitted: ["shortlisted", "rejected", "withdrawn", "accepted"],
  shortlisted: ["accepted", "rejected", "withdrawn"],
  accepted: [],
  rejected: [],
  withdrawn: [],
};

export function assertProposalTransition(from: ProposalStatus, to: ProposalStatus) {
  if (!PROPOSAL_TRANSITIONS[from].includes(to)) {
    throw new DomainError("CONFLICT_STATE", \`Transición de propuesta inválida: \${from} -> \${to}\`);
  }
}

export type MilestoneStatus =
  | "pending"
  | "funded"
  | "in_progress"
  | "submitted_for_review"
  | "changes_requested"
  | "approved"
  | "released"
  | "disputed"
  | "refunded"
  | "partially_refunded";

const MILESTONE_TRANSITIONS: Record<MilestoneStatus, readonly MilestoneStatus[]> = {
  pending: ["funded", "in_progress"],
  funded: ["in_progress", "refunded"],
  in_progress: ["submitted_for_review", "disputed"],
  submitted_for_review: ["approved", "changes_requested", "disputed"],
  changes_requested: ["submitted_for_review", "disputed"],
  approved: ["released"],
  disputed: ["released", "refunded", "partially_refunded"],
  released: [],
  refunded: [],
  partially_refunded: [],
};

export function assertMilestoneTransition(from: MilestoneStatus, to: MilestoneStatus) {
  if (!MILESTONE_TRANSITIONS[from].includes(to)) {
    throw new DomainError("CONFLICT_STATE", \`Transición de hito inválida: \${from} -> \${to}\`);
  }
}
`,
  },
  {
    path: "src/modules/auth-profiles/schemas.ts",
    content: `import { z } from "zod";

export const switchActiveRoleSchema = z.object({
  targetRole: z.enum(["client", "freelancer"]),
}).strict();

export const upsertFreelancerProfileSchema = z.object({
  headline: z.string().trim().min(8, "Mínimo 8 caracteres").max(120),
  bio: z.string().trim().min(30, "Describe tu experiencia (mínimo 30 caracteres)").max(2000),
  hourlyRefMinor: z.number().int().min(0).max(100_000_00).nullable().optional(),
  availabilityStatus: z.enum(["available", "busy", "unavailable"]).default("available"),
  portfolioUrls: z.array(z.string().url("URL inválida")).max(5).default([]),
}).strict();

export const createOrganizationSchema = z.object({
  legalName: z.string().trim().min(3).max(160),
  tradeName: z.string().trim().max(120).optional().default(""),
  taxId: z.string().trim().min(5).max(40),
  taxIdType: z.enum(["NIT", "RUT", "RFC", "CUIT", "RUC", "OTRO"]),
  countryCode: z.string().trim().length(2).toUpperCase(),
  billingEmail: z.string().trim().email("Correo de facturación inválido"),
}).strict();

export const addOrgMemberSchema = z.object({
  organizationId: z.string().uuid(),
  memberEmail: z.string().trim().email(),
  role: z.enum(["hiring_manager", "finance_viewer"]),
}).strict();
`,
  },
  {
    path: "src/modules/auth-profiles/service.ts",
    content: `import type { SupabaseClient } from "@supabase/supabase-js";
import { DomainError } from "@/lib/errors";
import type {
  createOrganizationSchema,
  switchActiveRoleSchema,
  upsertFreelancerProfileSchema,
} from "./schemas";
import type { z } from "zod";

export async function requireAuthenticatedUser(supabase: SupabaseClient) {
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) {
    throw new DomainError("UNAUTHENTICATED", "Debes iniciar sesión para continuar.");
  }
  return data.user;
}

export async function switchActiveRole(
  supabase: SupabaseClient,
  input: z.infer<typeof switchActiveRoleSchema>
) {
  const user = await requireAuthenticatedUser(supabase);

  const { data: profile, error: fetchErr } = await supabase
    .from("profiles")
    .select("id, can_act_as_client, can_act_as_freelancer, active_role")
    .eq("id", user.id)
    .single();

  if (fetchErr || !profile) {
    throw new DomainError("NOT_FOUND", "Perfil de usuario no encontrado.");
  }

  if (input.targetRole === "freelancer" && !profile.can_act_as_freelancer) {
    throw new DomainError(
      "FORBIDDEN",
      "Primero completa tu perfil profesional de freelancer para activar este modo."
    );
  }

  if (input.targetRole === "client" && !profile.can_act_as_client) {
    throw new DomainError("FORBIDDEN", "Tu cuenta no tiene habilitado el modo cliente.");
  }

  if (profile.active_role === input.targetRole) {
    return { activeRole: profile.active_role };
  }

  const { error: updateErr } = await supabase
    .from("profiles")
    .update({ active_role: input.targetRole })
    .eq("id", user.id);

  if (updateErr) {
    throw new DomainError("INTERNAL_ERROR", "No se pudo cambiar el rol activo.");
  }

  return { activeRole: input.targetRole };
}

export async function upsertFreelancerProfile(
  supabase: SupabaseClient,
  input: z.infer<typeof upsertFreelancerProfileSchema>
) {
  const user = await requireAuthenticatedUser(supabase);

  const { error: fpErr } = await supabase.from("freelancer_profiles").upsert(
    {
      profile_id: user.id,
      headline: input.headline,
      bio: input.bio,
      hourly_ref_minor: input.hourlyRefMinor ?? null,
      currency_code: "USD",
      availability_status: input.availabilityStatus,
      portfolio_urls: input.portfolioUrls,
    },
    { onConflict: "profile_id" }
  );

  if (fpErr) {
    throw new DomainError("INTERNAL_ERROR", "No se pudo guardar el perfil profesional.");
  }

  const { error: profErr } = await supabase
    .from("profiles")
    .update({ can_act_as_freelancer: true })
    .eq("id", user.id);

  if (profErr) {
    throw new DomainError("INTERNAL_ERROR", "No se pudo habilitar el modo freelancer.");
  }

  return { profileId: user.id, canActAsFreelancer: true };
}

export async function createOrganization(
  supabase: SupabaseClient,
  input: z.infer<typeof createOrganizationSchema>
) {
  await requireAuthenticatedUser(supabase);

  const { data: orgId, error } = await supabase.rpc("create_organization_with_owner", {
    p_legal_name: input.legalName,
    p_trade_name: input.tradeName ?? "",
    p_tax_id: input.taxId,
    p_tax_id_type: input.taxIdType,
    p_country_code: input.countryCode,
    p_billing_email: input.billingEmail,
  });

  if (error || !orgId) {
    throw new DomainError("INTERNAL_ERROR", "No se pudo registrar la cuenta de empresa.");
  }

  return { organizationId: orgId as string };
}
`,
  },
  {
    path: "src/modules/auth-profiles/actions.ts",
    content: `"use server";

import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { DomainError, toActionError, type ActionResult } from "@/lib/errors";
import {
  createOrganizationSchema,
  switchActiveRoleSchema,
  upsertFreelancerProfileSchema,
} from "./schemas";
import * as service from "./service";

export async function switchActiveRoleAction(
  rawInput: unknown
): Promise<ActionResult<{ activeRole: string }>> {
  try {
    const parsed = switchActiveRoleSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError("VALIDATION_ERROR", "Datos inválidos.", parsed.error.flatten().fieldErrors);
    }
    const supabase = await createServerSupabaseClient();
    const data = await service.switchActiveRole(supabase, parsed.data);
    revalidatePath("/");
    return { ok: true, data };
  } catch (err) {
    return toActionError(err);
  }
}

export async function upsertFreelancerProfileAction(
  rawInput: unknown
): Promise<ActionResult<{ profileId: string; canActAsFreelancer: boolean }>> {
  try {
    const parsed = upsertFreelancerProfileSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError("VALIDATION_ERROR", "Revisa los campos del perfil.", parsed.error.flatten().fieldErrors);
    }
    const supabase = await createServerSupabaseClient();
    const data = await service.upsertFreelancerProfile(supabase, parsed.data);
    revalidatePath("/settings/context");
    return { ok: true, data };
  } catch (err) {
    return toActionError(err);
  }
}

export async function createOrganizationAction(
  rawInput: unknown
): Promise<ActionResult<{ organizationId: string }>> {
  try {
    const parsed = createOrganizationSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError("VALIDATION_ERROR", "Revisa los datos fiscales.", parsed.error.flatten().fieldErrors);
    }
    const supabase = await createServerSupabaseClient();
    const data = await service.createOrganization(supabase, parsed.data);
    revalidatePath("/settings/context");
    return { ok: true, data };
  } catch (err) {
    return toActionError(err);
  }
}
`,
  },
  {
    path: "src/modules/auth-profiles/__tests__/auth-profiles.test.ts",
    content: `import { describe, it, expect, vi } from "vitest";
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
`,
  },
  {
    path: "src/components/auth/RoleContextSwitcher.tsx",
    content: `"use client";

import { useState, useTransition } from "react";
import { switchActiveRoleAction } from "@/modules/auth-profiles/actions";

interface RoleContextSwitcherProps {
  activeRole: "client" | "freelancer";
  canActAsFreelancer: boolean;
}

export function RoleContextSwitcher({
  activeRole,
  canActAsFreelancer,
}: RoleContextSwitcherProps) {
  const [isPending, startTransition] = useTransition();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSwitch = (targetRole: "client" | "freelancer") => {
    if (targetRole === activeRole || isPending) return;
    setErrorMsg(null);

    startTransition(async () => {
      try {
        const res = await switchActiveRoleAction({ targetRole });
        if (!res.ok) {
          setErrorMsg(res.error.message);
        }
      } catch {
        setErrorMsg("Error de red al cambiar de modo. Verifica tu conexión.");
      }
    });
  };

  return (
    <div className="space-y-2">
      <div className="inline-flex rounded-lg border bg-muted p-1">
        <button
          type="button"
          disabled={isPending}
          onClick={() => handleSwitch("client")}
          className={\`rounded-md px-3 py-1.5 text-sm font-medium transition \${
            activeRole === "client"
              ? "bg-background shadow-sm text-foreground"
              : "text-muted-foreground hover:text-foreground"
          }\`}
        >
          {isPending && activeRole !== "client" ? "Cambiando..." : "Modo Cliente"}
        </button>

        <button
          type="button"
          disabled={isPending || !canActAsFreelancer}
          onClick={() => handleSwitch("freelancer")}
          title={!canActAsFreelancer ? "Completa tu perfil profesional primero" : undefined}
          className={\`rounded-md px-3 py-1.5 text-sm font-medium transition disabled:opacity-50 \${
            activeRole === "freelancer"
              ? "bg-background shadow-sm text-foreground"
              : "text-muted-foreground hover:text-foreground"
          }\`}
        >
          {isPending && activeRole !== "freelancer" ? "Cambiando..." : "Modo Freelancer"}
        </button>
      </div>

      {errorMsg && (
        <p role="alert" className="text-xs text-red-600">
          {errorMsg}
        </p>
      )}
    </div>
  );
}
`,
  },
  {
    path: "src/modules/projects/schemas.ts",
    content: `import { z } from "zod";

export const createProjectSchema = z
  .object({
    organizationId: z.string().uuid().nullable().optional(),
    categoryId: z.number().int().positive("Selecciona una categoría"),
    title: z.string().trim().min(10, "Mínimo 10 caracteres").max(140),
    description: z.string().trim().min(40, "Describe el requerimiento (mín. 40 caracteres)").max(5000),
    modality: z.enum(["fixed_price", "milestones"]),
    budgetMinMinor: z.number().int().positive("Presupuesto mínimo debe ser mayor a 0"),
    budgetMaxMinor: z.number().int().positive(),
    skillIds: z.array(z.number().int().positive()).min(1, "Elige al menos 1 habilidad").max(10),
    publishNow: z.boolean().default(false),
  })
  .strict()
  .refine((d) => d.budgetMaxMinor >= d.budgetMinMinor, {
    message: "El presupuesto máximo debe ser mayor o igual al mínimo",
    path: ["budgetMaxMinor"],
  });

export const searchProjectsSchema = z
  .object({
    query: z.string().trim().max(120).optional(),
    categoryId: z.number().int().positive().optional(),
    modality: z.enum(["fixed_price", "milestones"]).optional(),
    minBudgetMinor: z.number().int().nonnegative().optional(),
    skillIds: z.array(z.number().int().positive()).max(10).optional(),
    cursor: z.string().datetime().optional(),
    limit: z.number().int().min(1).max(50).default(20),
  })
  .strict();

export const transitionProjectStatusSchema = z
  .object({
    projectId: z.string().uuid(),
    targetStatus: z.enum(["published", "cancelled"]),
  })
  .strict();
`,
  },
  {
    path: "src/modules/projects/service.ts",
    content: `import type { SupabaseClient } from "@supabase/supabase-js";
import type { z } from "zod";
import { DomainError } from "@/lib/errors";
import { assertProjectTransition, type ProjectStatus } from "@/lib/state-machine";
import { requireAuthenticatedUser } from "@/modules/auth-profiles/service";
import type {
  createProjectSchema,
  searchProjectsSchema,
  transitionProjectStatusSchema,
} from "./schemas";

export async function createProject(
  supabase: SupabaseClient,
  input: z.infer<typeof createProjectSchema>
) {
  const user = await requireAuthenticatedUser(supabase);

  if (input.organizationId) {
    const { data: membership } = await supabase
      .from("organization_members")
      .select("role")
      .eq("organization_id", input.organizationId)
      .eq("profile_id", user.id)
      .in("role", ["owner", "hiring_manager"])
      .maybeSingle();

    if (!membership) {
      throw new DomainError(
        "FORBIDDEN",
        "No tienes permisos en esta empresa para publicar requerimientos."
      );
    }
  }

  const initialStatus: ProjectStatus = input.publishNow ? "published" : "draft";

  const { data: project, error: insertErr } = await supabase
    .from("projects")
    .insert({
      client_profile_id: input.organizationId ? null : user.id,
      organization_id: input.organizationId ?? null,
      created_by_profile_id: user.id,
      category_id: input.categoryId,
      title: input.title,
      description: input.description,
      modality: input.modality,
      budget_min_minor: input.budgetMinMinor,
      budget_max_minor: input.budgetMaxMinor,
      currency_code: "USD",
      status: initialStatus,
      published_at: input.publishNow ? new Date().toISOString() : null,
    })
    .select("id, status")
    .single();

  if (insertErr || !project) {
    throw new DomainError("INTERNAL_ERROR", "No se pudo crear el requerimiento.");
  }

  const skillRows = input.skillIds.map((skillId) => ({
    project_id: project.id,
    skill_id: skillId,
  }));

  const { error: skillsErr } = await supabase.from("project_skills").insert(skillRows);
  if (skillsErr) {
    throw new DomainError("INTERNAL_ERROR", "Proyecto creado, pero falló la asignación de habilidades.");
  }

  return { projectId: project.id as string, status: project.status as ProjectStatus };
}

export async function transitionProjectStatus(
  supabase: SupabaseClient,
  input: z.infer<typeof transitionProjectStatusSchema>
) {
  await requireAuthenticatedUser(supabase);

  const { data: project, error } = await supabase
    .from("projects")
    .select("id, status")
    .eq("id", input.projectId)
    .single();

  if (error || !project) {
    throw new DomainError("NOT_FOUND", "Requerimiento no encontrado.");
  }

  assertProjectTransition(project.status as ProjectStatus, input.targetStatus);

  const { error: updateErr } = await supabase
    .from("projects")
    .update({
      status: input.targetStatus,
      published_at: input.targetStatus === "published" ? new Date().toISOString() : undefined,
      updated_at: new Date().toISOString(),
    })
    .eq("id", input.projectId);

  if (updateErr) {
    throw new DomainError("FORBIDDEN", "No tienes permisos para actualizar este proyecto.");
  }

  return { projectId: input.projectId, status: input.targetStatus };
}

export async function searchPublishedProjects(
  supabase: SupabaseClient,
  input: z.infer<typeof searchProjectsSchema>
) {
  const { data, error } = await supabase.rpc("search_published_projects", {
    p_query: input.query ?? null,
    p_category_id: input.categoryId ?? null,
    p_modality: input.modality ?? null,
    p_min_budget_minor: input.minBudgetMinor ?? null,
    p_skill_ids: input.skillIds ?? null,
    p_cursor: input.cursor ?? null,
    p_limit: input.limit,
  });

  if (error) {
    throw new DomainError("INTERNAL_ERROR", "Error al buscar requerimientos.");
  }

  const items = data ?? [];
  const nextCursor =
    items.length === input.limit ? items[items.length - 1].published_at : null;

  return { items, nextCursor };
}
`,
  },
  {
    path: "src/modules/projects/actions.ts",
    content: `"use server";

import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { DomainError, toActionError, type ActionResult } from "@/lib/errors";
import { createProjectSchema, transitionProjectStatusSchema } from "./schemas";
import * as service from "./service";

export async function createProjectAction(
  rawInput: unknown
): Promise<ActionResult<{ projectId: string; status: string }>> {
  try {
    const parsed = createProjectSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError(
        "VALIDATION_ERROR",
        "Revisa los campos del requerimiento.",
        parsed.error.flatten().fieldErrors
      );
    }
    const supabase = await createServerSupabaseClient();
    const data = await service.createProject(supabase, parsed.data);
    revalidatePath("/projects");
    return { ok: true, data };
  } catch (err) {
    return toActionError(err);
  }
}

export async function transitionProjectStatusAction(
  rawInput: unknown
): Promise<ActionResult<{ projectId: string; status: string }>> {
  try {
    const parsed = transitionProjectStatusSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError("VALIDATION_ERROR", "Estado inválido.");
    }
    const supabase = await createServerSupabaseClient();
    const data = await service.transitionProjectStatus(supabase, parsed.data);
    revalidatePath("/projects");
    return { ok: true, data };
  } catch (err) {
    return toActionError(err);
  }
}
`,
  },
  {
    path: "src/modules/projects/__tests__/projects.test.ts",
    content: `import { describe, it, expect } from "vitest";
import { createProjectSchema } from "../schemas";
import { assertProjectTransition } from "@/lib/state-machine";
import { DomainError } from "@/lib/errors";

describe("Módulo 2 — Proyectos y Taxonomía", () => {
  it("rechaza presupuesto máximo menor al mínimo", () => {
    const res = createProjectSchema.safeParse({
      categoryId: 1,
      title: "Desarrollo de plataforma web en Next.js",
      description: "Necesitamos desarrollar una aplicación web con autenticación y panel de control.",
      modality: "fixed_price",
      budgetMinMinor: 50000,
      budgetMaxMinor: 30000,
      skillIds: [1, 2],
      publishNow: true,
    });
    expect(res.success).toBe(false);
  });

  it("bloquea transición inválida draft -> contracted", () => {
    expect(() => assertProjectTransition("draft", "contracted")).toThrow(DomainError);
  });

  it("permite transición válida draft -> published", () => {
    expect(() => assertProjectTransition("draft", "published")).not.toThrow();
  });
});
`,
  },
  {
    path: "src/components/projects/CreateProjectForm.tsx",
    content: `"use client";

import { useState, useTransition } from "react";
import { createProjectAction } from "@/modules/projects/actions";

interface CategoryOption {
  id: number;
  name: string;
}

interface SkillOption {
  id: number;
  name: string;
}

interface CreateProjectFormProps {
  categories: CategoryOption[];
  skills: SkillOption[];
  organizationId?: string | null;
}

export function CreateProjectForm({
  categories,
  skills,
  organizationId = null,
}: CreateProjectFormProps) {
  const [isPending, startTransition] = useTransition();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [selectedSkills, setSelectedSkills] = useState<number[]>([]);

  const toggleSkill = (id: number) => {
    setSelectedSkills((prev) =>
      prev.includes(id) ? prev.filter((s) => s !== id) : [...prev, id]
    );
  };

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>, publishNow: boolean) => {
    e.preventDefault();
    if (isPending) return;

    setErrorMsg(null);
    setFieldErrors({});
    const form = new FormData(e.currentTarget);

    const payload = {
      organizationId,
      categoryId: Number(form.get("categoryId")),
      title: String(form.get("title") ?? ""),
      description: String(form.get("description") ?? ""),
      modality: String(form.get("modality") ?? "fixed_price"),
      budgetMinMinor: Math.round(Number(form.get("budgetMinUsd") ?? 0) * 100),
      budgetMaxMinor: Math.round(Number(form.get("budgetMaxUsd") ?? 0) * 100),
      skillIds: selectedSkills,
      publishNow,
    };

    startTransition(async () => {
      try {
        const res = await createProjectAction(payload);
        if (!res.ok) {
          setErrorMsg(res.error.message);
          if (res.error.fieldErrors) setFieldErrors(res.error.fieldErrors);
        }
      } catch {
        setErrorMsg("Error de red al guardar el requerimiento.");
      }
    });
  };

  if (categories.length === 0) {
    return (
      <p className="rounded-md border p-4 text-sm text-muted-foreground">
        No hay categorías disponibles en este momento.
      </p>
    );
  }

  return (
    <form onSubmit={(e) => handleSubmit(e, true)} className="space-y-4">
      <div>
        <label className="block text-sm font-medium">Título del requerimiento</label>
        <input name="title" required className="mt-1 w-full rounded-md border px-3 py-2 text-sm" />
        {fieldErrors.title && <p className="text-xs text-red-600">{fieldErrors.title[0]}</p>}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className="block text-sm font-medium">Categoría</label>
          <select name="categoryId" required className="mt-1 w-full rounded-md border px-3 py-2 text-sm">
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-sm font-medium">Modalidad</label>
          <select name="modality" className="mt-1 w-full rounded-md border px-3 py-2 text-sm">
            <option value="fixed_price">Precio Fijo (1 hito)</option>
            <option value="milestones">Por Hitos Múltiples</option>
          </select>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className="block text-sm font-medium">Presupuesto mínimo (USD)</label>
          <input name="budgetMinUsd" type="number" min="1" step="0.01" required className="mt-1 w-full rounded-md border px-3 py-2 text-sm" />
        </div>
        <div>
          <label className="block text-sm font-medium">Presupuesto máximo (USD)</label>
          <input name="budgetMaxUsd" type="number" min="1" step="0.01" required className="mt-1 w-full rounded-md border px-3 py-2 text-sm" />
          {fieldErrors.budgetMaxMinor && <p className="text-xs text-red-600">{fieldErrors.budgetMaxMinor[0]}</p>}
        </div>
      </div>

      <div>
        <label className="block text-sm font-medium">Habilidades requeridas</label>
        <div className="mt-2 flex flex-wrap gap-2">
          {skills.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => toggleSkill(s.id)}
              className={\`rounded-full border px-3 py-1 text-xs \${
                selectedSkills.includes(s.id) ? "bg-foreground text-background" : "bg-background"
              }\`}
            >
              {s.name}
            </button>
          ))}
        </div>
        {fieldErrors.skillIds && <p className="text-xs text-red-600">{fieldErrors.skillIds[0]}</p>}
      </div>

      <div>
        <label className="block text-sm font-medium">Descripción detallada</label>
        <textarea name="description" rows={5} required className="mt-1 w-full rounded-md border px-3 py-2 text-sm" />
        {fieldErrors.description && <p className="text-xs text-red-600">{fieldErrors.description[0]}</p>}
      </div>

      {errorMsg && <p role="alert" className="text-sm text-red-600">{errorMsg}</p>}

      <button
        type="submit"
        disabled={isPending}
        className="rounded-md bg-foreground px-4 py-2 text-sm font-medium text-background disabled:opacity-50"
      >
        {isPending ? "Publicando..." : "Publicar Requerimiento"}
      </button>
    </form>
  );
}
`,
  },
  {
    path: "src/modules/messaging/anti-evasion.ts",
    content: `const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}/gi;
const URL_REGEX = /(https?:\\/\\/[^\\s]+|www\\.[^\\s]+|wa\\.me\\/[^\\s]+|t\\.me\\/[^\\s]+)/gi;
const PHONE_REGEX = /(?:\\+?\\d{1,3}[\\s.-]?)?(?:\\(?\\d{2,4}\\)?[\\s.-]?)?\\d{3,4}[\\s.-]?\\d{4}/g;

export function sanitizePreContractMessage(body: string, isContractActive: boolean) {
  if (isContractActive) {
    return { sanitizedBody: body, hasBlockedContactInfo: false };
  }

  let blocked = false;
  const replaceAndFlag = (text: string, regex: RegExp, label: string) =>
    text.replace(regex, () => {
      blocked = true;
      return \`[\${label} oculto hasta fondear contrato]\`;
    });

  let sanitized = replaceAndFlag(body, EMAIL_REGEX, "correo");
  sanitized = replaceAndFlag(sanitized, URL_REGEX, "enlace");
  sanitized = replaceAndFlag(sanitized, PHONE_REGEX, "teléfono");

  return { sanitizedBody: sanitized, hasBlockedContactInfo: blocked };
}
`,
  },
  {
    path: "src/modules/proposals/schemas.ts",
    content: `import { z } from "zod";

export const proposalMilestoneInputSchema = z
  .object({
    title: z.string().trim().min(4, "Mínimo 4 caracteres").max(120),
    description: z.string().trim().min(10, "Mínimo 10 caracteres").max(1000),
    amountMinor: z.number().int().positive("El monto debe ser mayor a 0"),
    dueDays: z.number().int().min(1).max(365),
  })
  .strict();

export const submitProposalSchema = z
  .object({
    projectId: z.string().uuid(),
    coverLetter: z.string().trim().min(30, "Explica tu enfoque (mín. 30 caracteres)").max(3000),
    estimatedDays: z.number().int().min(1).max(365),
    milestones: z.array(proposalMilestoneInputSchema).min(1).max(10),
  })
  .strict();

export const acceptProposalSchema = z
  .object({
    proposalId: z.string().uuid(),
  })
  .strict();
`,
  },
  {
    path: "src/modules/proposals/service.ts",
    content: `import type { SupabaseClient } from "@supabase/supabase-js";
import type { z } from "zod";
import { DomainError } from "@/lib/errors";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { requireAuthenticatedUser } from "@/modules/auth-profiles/service";
import type { acceptProposalSchema, submitProposalSchema } from "./schemas";

export async function submitProposal(
  supabase: SupabaseClient,
  input: z.infer<typeof submitProposalSchema>
) {
  const user = await requireAuthenticatedUser(supabase);

  const { data: project, error: projErr } = await supabase
    .from("projects")
    .select("id, status, modality, client_profile_id, organization_id")
    .eq("id", input.projectId)
    .single();

  if (projErr || !project) {
    throw new DomainError("NOT_FOUND", "Proyecto no encontrado.");
  }
  if (!["published", "in_negotiation"].includes(project.status)) {
    throw new DomainError("CONFLICT_STATE", "Este proyecto ya no recibe propuestas.");
  }
  if (project.modality === "fixed_price" && input.milestones.length !== 1) {
    throw new DomainError(
      "VALIDATION_ERROR",
      "Los proyectos de precio fijo deben enviarse con exactamente 1 hito por el 100%."
    );
  }
  if (project.client_profile_id === user.id) {
    throw new DomainError("FORBIDDEN", "No puedes enviar una propuesta a tu propio proyecto.");
  }

  const totalMinor = input.milestones.reduce((acc, m) => acc + m.amountMinor, 0);

  const { data: proposal, error: insertErr } = await supabase
    .from("proposals")
    .insert({
      project_id: input.projectId,
      freelancer_id: user.id,
      cover_letter: input.coverLetter,
      proposed_total_minor: totalMinor,
      currency_code: "USD",
      estimated_days: input.estimatedDays,
      status: "submitted",
    })
    .select("id")
    .single();

  if (insertErr || !proposal) {
    throw new DomainError("CONFLICT_STATE", "Ya enviaste una propuesta a este proyecto o no tienes perfil freelancer.");
  }

  const milestoneRows = input.milestones.map((m, idx) => ({
    proposal_id: proposal.id,
    position: idx + 1,
    title: m.title,
    description: m.description,
    amount_minor: m.amountMinor,
    due_days: m.dueDays,
  }));

  const { error: msErr } = await supabase.from("proposal_milestones").insert(milestoneRows);
  if (msErr) {
    throw new DomainError("INTERNAL_ERROR", "Error al guardar los hitos de la propuesta.");
  }

  await supabase.from("conversations").insert({ proposal_id: proposal.id });

  return { proposalId: proposal.id as string, proposedTotalMinor: totalMinor };
}

export async function acceptProposal(
  supabase: SupabaseClient,
  input: z.infer<typeof acceptProposalSchema>
) {
  const user = await requireAuthenticatedUser(supabase);
  const adminClient = createAdminSupabaseClient();

  const { data: contractId, error } = await adminClient.rpc(
    "accept_proposal_create_contract",
    {
      p_proposal_id: input.proposalId,
      p_actor_id: user.id,
      p_client_fee_bps: 0,
      p_freelancer_fee_bps: 0,
    }
  );

  if (error || !contractId) {
    throw new DomainError("CONFLICT_STATE", error?.message ?? "No se pudo aceptar la propuesta.");
  }

  return { contractId: contractId as string };
}
`,
  },
  {
    path: "src/modules/proposals/__tests__/proposals-messaging.test.ts",
    content: `import { describe, it, expect } from "vitest";
import { calculateContractAmounts } from "@/lib/money";
import { assertProposalTransition } from "@/lib/state-machine";
import { sanitizePreContractMessage } from "@/modules/messaging/anti-evasion";
import { DomainError } from "@/lib/errors";

describe("Módulo 3 — Propuestas, Contratos y Anti-Evasión", () => {
  it("calcula montos exactos con comisión 0% / 0%", () => {
    const res = calculateContractAmounts(15000, 0, 0);
    expect(res.netPayoutMinor).toBe(15000);
    expect(res.totalClientChargeMinor).toBe(15000);
  });

  it("bloquea transición inválida rejected -> accepted", () => {
    expect(() => assertProposalTransition("rejected", "accepted")).toThrow(DomainError);
  });

  it("oculta correo, teléfono y enlace wa.me antes de fondear el contrato", () => {
    const res = sanitizePreContractMessage(
      "Escríbeme a dev@test.bo o al +591 70012345 o https://wa.me/59170012345",
      false
    );
    expect(res.hasBlockedContactInfo).toBe(true);
    expect(res.sanitizedBody).not.toContain("dev@test.bo");
    expect(res.sanitizedBody).not.toContain("70012345");
    expect(res.sanitizedBody).not.toContain("wa.me");
  });

  it("permite compartir contacto cuando el contrato ya está active", () => {
    const res = sanitizePreContractMessage("Mi correo es dev@test.bo", true);
    expect(res.hasBlockedContactInfo).toBe(false);
    expect(res.sanitizedBody).toContain("dev@test.bo");
  });
});
`,
  },
  {
    path: "src/components/proposals/SubmitProposalForm.tsx",
    content: `"use client";

import { useState, useTransition } from "react";
import { submitProposalAction } from "@/modules/proposals/actions";

interface SubmitProposalFormProps {
  projectId: string;
  modality: "fixed_price" | "milestones";
}

export function SubmitProposalForm({ projectId, modality }: SubmitProposalFormProps) {
  const [isPending, startTransition] = useTransition();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [milestones, setMilestones] = useState([
    { title: modality === "fixed_price" ? "Entrega total" : "Hito 1", description: "", amountUsd: "", dueDays: "7" },
  ]);

  const addMilestone = () => {
    if (modality === "fixed_price" || milestones.length >= 10) return;
    setMilestones((prev) => [
      ...prev,
      { title: \`Hito \${prev.length + 1}\`, description: "", amountUsd: "", dueDays: "7" },
    ]);
  };

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isPending) return;
    setErrorMsg(null);
    const form = new FormData(e.currentTarget);

    const payload = {
      projectId,
      coverLetter: String(form.get("coverLetter") ?? ""),
      estimatedDays: milestones.reduce((acc, m) => acc + Number(m.dueDays || 0), 0),
      milestones: milestones.map((m) => ({
        title: m.title,
        description: m.description,
        amountMinor: Math.round(Number(m.amountUsd || 0) * 100),
        dueDays: Number(m.dueDays || 1),
      })),
    };

    startTransition(async () => {
      try {
        const res = await submitProposalAction(payload);
        if (!res.ok) setErrorMsg(res.error.message);
      } catch {
        setErrorMsg("Error de red al enviar la propuesta.");
      }
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <label className="block text-sm font-medium">Carta de presentación y enfoque</label>
        <textarea name="coverLetter" rows={4} required className="mt-1 w-full rounded-md border px-3 py-2 text-sm" />
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium">
            {modality === "fixed_price" ? "Pago único (1 hito)" : "Desglose por hitos"}
          </span>
          {modality === "milestones" && (
            <button type="button" onClick={addMilestone} className="text-xs underline">
              + Agregar hito
            </button>
          )}
        </div>

        {milestones.map((m, idx) => (
          <div key={idx} className="grid grid-cols-1 gap-2 rounded-md border p-3 sm:grid-cols-4">
            <input
              value={m.title}
              onChange={(e) => {
                const copy = [...milestones];
                copy[idx].title = e.target.value;
                setMilestones(copy);
              }}
              placeholder="Título"
              required
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              value={m.description}
              onChange={(e) => {
                const copy = [...milestones];
                copy[idx].description = e.target.value;
                setMilestones(copy);
              }}
              placeholder="Entregable del hito"
              required
              className="rounded border px-2 py-1 text-sm sm:col-span-2"
            />
            <input
              type="number"
              min="1"
              step="0.01"
              value={m.amountUsd}
              onChange={(e) => {
                const copy = [...milestones];
                copy[idx].amountUsd = e.target.value;
                setMilestones(copy);
              }}
              placeholder="USD"
              required
              className="rounded border px-2 py-1 text-sm"
            />
          </div>
        ))}
      </div>

      {errorMsg && <p role="alert" className="text-sm text-red-600">{errorMsg}</p>}

      <button
        type="submit"
        disabled={isPending}
        className="rounded-md bg-foreground px-4 py-2 text-sm font-medium text-background disabled:opacity-50"
      >
        {isPending ? "Enviando..." : "Enviar Propuesta"}
      </button>
    </form>
  );
}
`,
  },
  {
    path: "src/modules/payments/adapters/payment-provider.interface.ts",
    content: `export interface FundingIntentParams {
  transactionId: string;
  milestoneId: string;
  amountMinorUnits: number;
  currency: "USD";
  payerEmail: string;
  idempotencyKey: string;
}

export interface FundingIntentResult {
  providerTxRef: string;
  status: "initiated" | "pending_verification" | "succeeded";
  checkoutUrl?: string;
  qrInstructions?: {
    referenceCode: string;
    localAmountMinor: number;
    localCurrency: "BOB";
    exchangeRateMicros: number;
  };
}

export interface ParsedWebhookEvent {
  externalEventId: string;
  transactionId: string;
  providerTxRef: string;
  status: "succeeded" | "failed";
}

export interface PaymentProviderAdapter {
  readonly providerName: string;
  createFundingIntent(params: FundingIntentParams): Promise<FundingIntentResult>;
  verifyAndParseWebhook(rawBody: string, headers: Headers): Promise<ParsedWebhookEvent>;
  initiatePayout(params: { payoutId: string; amountMinorUnits: number; currency: "USD"; idempotencyKey: string }): Promise<{ providerTxRef: string }>;
  initiateRefund(params: { transactionRef: string; amountMinorUnits: number; reason: string; idempotencyKey: string }): Promise<{ providerTxRef: string }>;
}
`,
  },
  {
    path: "src/modules/payments/adapters/mock.adapter.ts",
    content: `import crypto from "node:crypto";
import type { PaymentProviderAdapter } from "./payment-provider.interface";

export class MockPaymentAdapter implements PaymentProviderAdapter {
  readonly providerName = "mock";

  async createFundingIntent(params: Parameters<PaymentProviderAdapter["createFundingIntent"]>[0]) {
    return {
      providerTxRef: \`mock_tx_\${params.transactionId}\`,
      status: "succeeded" as const,
    };
  }

  async verifyAndParseWebhook(rawBody: string, headers: Headers) {
    const sig = headers.get("x-mock-signature") ?? "";
    const secret = process.env.MOCK_WEBHOOK_SECRET ?? "dev_secret";
    const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
    if (sig !== expected) {
      throw new Error("Firma de webhook inválida");
    }
    return JSON.parse(rawBody);
  }

  async initiatePayout(params: Parameters<PaymentProviderAdapter["initiatePayout"]>[0]) {
    return { providerTxRef: \`mock_payout_\${params.payoutId}\` };
  }

  async initiateRefund(params: Parameters<PaymentProviderAdapter["initiateRefund"]>[0]) {
    return { providerTxRef: \`mock_refund_\${params.transactionRef}\` };
  }
}
`,
  },
  {
    path: "src/modules/payments/adapters/bolivia-qr-transfer.adapter.ts",
    content: `import type { PaymentProviderAdapter } from "./payment-provider.interface";

export class BoliviaQRTransferAdapter implements PaymentProviderAdapter {
  readonly providerName = "bolivia_qr";
  private readonly defaultRateMicros = 6_960_000;

  async createFundingIntent(params: Parameters<PaymentProviderAdapter["createFundingIntent"]>[0]) {
    const rateMicros = Number(process.env.BOLIVIA_EXCHANGE_RATE_MICROS ?? this.defaultRateMicros);
    const localAmountMinor = Math.round((params.amountMinorUnits * rateMicros) / 1_000_000);
    const ref = \`BO-QR-\${params.transactionId.slice(0, 8).toUpperCase()}\`;

    return {
      providerTxRef: ref,
      status: "pending_verification" as const,
      qrInstructions: {
        referenceCode: ref,
        localAmountMinor,
        localCurrency: "BOB" as const,
        exchangeRateMicros: rateMicros,
      },
    };
  }

  async verifyAndParseWebhook(): Promise<never> {
    throw new Error("BoliviaQRTransferAdapter usa verificación de comprobante por Admin o conciliación bancaria");
  }

  async initiatePayout(params: Parameters<PaymentProviderAdapter["initiatePayout"]>[0]) {
    return { providerTxRef: \`bo_payout_\${params.payoutId}\` };
  }

  async initiateRefund(params: Parameters<PaymentProviderAdapter["initiateRefund"]>[0]) {
    return { providerTxRef: \`bo_refund_\${params.transactionRef}\` };
  }
}
`,
  },
  {
    path: "src/app/api/webhooks/payments/[provider]/route.ts",
    content: `import { NextResponse } from "next/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { MockPaymentAdapter } from "@/modules/payments/adapters/mock.adapter";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ provider: string }> }
) {
  const { provider } = await params;
  if (provider !== "mock") {
    return NextResponse.json({ error: "Proveedor no soportado" }, { status: 400 });
  }

  const rawBody = await req.text();
  const adapter = new MockPaymentAdapter();

  try {
    const event = await adapter.verifyAndParseWebhook(rawBody, req.headers);
    const admin = createAdminSupabaseClient();

    const { error: dupErr } = await admin.from("webhook_events").insert({
      provider,
      external_event_id: event.externalEventId,
      payload: event,
    });

    if (dupErr?.code === "23505") {
      return NextResponse.json({ ok: true, deduplicated: true });
    }

    if (event.status === "succeeded") {
      await admin.rpc("confirm_milestone_funding", {
        p_transaction_id: event.transactionId,
        p_provider_tx_ref: event.providerTxRef,
        p_actor_id: "00000000-0000-0000-0000-000000000000",
      });
    }

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Webhook inválido" }, { status: 400 });
  }
}
`,
  },
  {
    path: "src/modules/payments/__tests__/payments-milestones.test.ts",
    content: `import { describe, it, expect } from "vitest";
import crypto from "node:crypto";
import { assertMilestoneTransition } from "@/lib/state-machine";
import { MockPaymentAdapter } from "../adapters/mock.adapter";
import { DomainError } from "@/lib/errors";

describe("Módulo 4 — Pagos, Hitos y Máquinas de Estado", () => {
  it("impide aprobar un hito pendiente sin fondeo ni entrega previa", () => {
    expect(() => assertMilestoneTransition("pending", "approved")).toThrow(DomainError);
  });

  it("impide liberar fondos sin pasar por approved", () => {
    expect(() => assertMilestoneTransition("submitted_for_review", "released")).toThrow(DomainError);
  });

  it("valida firma HMAC correcta en MockPaymentAdapter y rechaza firma adulterada", async () => {
    const adapter = new MockPaymentAdapter();
    const body = JSON.stringify({ externalEventId: "evt_1", transactionId: "tx_1", providerTxRef: "ref_1", status: "succeeded" });
    const sig = crypto.createHmac("sha256", "dev_secret").update(body).digest("hex");

    const parsed = await adapter.verifyAndParseWebhook(body, new Headers({ "x-mock-signature": sig }));
    expect(parsed.externalEventId).toBe("evt_1");

    await expect(
      adapter.verifyAndParseWebhook(body, new Headers({ "x-mock-signature": "bad_sig" }))
    ).rejects.toThrow();
  });
});
`,
  },
  {
    path: "src/components/contracts/MilestoneActionsCard.tsx",
    content: `"use client";

import { useState, useTransition } from "react";
import { fundMilestoneAction, reviewMilestoneAction } from "@/modules/contracts-milestones/actions";

interface MilestoneActionsCardProps {
  milestone: {
    id: string;
    position: number;
    title: string;
    amountMinor: number;
    status: string;
  };
  viewerRole: "client" | "freelancer";
}

export function MilestoneActionsCard({ milestone, viewerRole }: MilestoneActionsCardProps) {
  const [isPending, startTransition] = useTransition();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [provider, setProvider] = useState<"mock" | "bolivia_qr">("bolivia_qr");

  const handleFund = () => {
    if (isPending) return;
    setErrorMsg(null);
    const idempotencyKey = \`fund_\${milestone.id}_\${Date.now()}\`;

    startTransition(async () => {
      try {
        const res = await fundMilestoneAction({
          milestoneId: milestone.id,
          provider,
          idempotencyKey,
        });
        if (!res.ok) setErrorMsg(res.error.message);
      } catch {
        setErrorMsg("Error de red al iniciar el fondeo.");
      }
    });
  };

  const handleReview = (decision: "approve" | "request_changes") => {
    if (isPending) return;
    setErrorMsg(null);

    startTransition(async () => {
      try {
        const res = await reviewMilestoneAction({ milestoneId: milestone.id, decision });
        if (!res.ok) setErrorMsg(res.error.message);
      } catch {
        setErrorMsg("Error de red al procesar la revisión.");
      }
    });
  };

  return (
    <div className="space-y-3 rounded-lg border p-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">
          Hito {milestone.position}: {milestone.title}
        </h3>
        <span className="rounded bg-muted px-2 py-0.5 text-xs font-medium">
          \${(milestone.amountMinor / 100).toFixed(2)} USD · {milestone.status}
        </span>
      </div>

      {viewerRole === "client" && milestone.status === "pending" && (
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={provider}
            onChange={(e) => setProvider(e.target.value as "mock" | "bolivia_qr")}
            className="rounded border px-2 py-1 text-xs"
          >
            <option value="bolivia_qr">QR / Transferencia Bolivia</option>
            <option value="mock">Simulador (Mock Dev)</option>
          </select>
          <button
            type="button"
            disabled={isPending}
            onClick={handleFund}
            className="rounded bg-foreground px-3 py-1.5 text-xs font-medium text-background disabled:opacity-50"
          >
            {isPending ? "Procesando..." : "Fondear Hito"}
          </button>
        </div>
      )}

      {viewerRole === "client" && milestone.status === "submitted_for_review" && (
        <div className="flex gap-2">
          <button
            type="button"
            disabled={isPending}
            onClick={() => handleReview("approve")}
            className="rounded bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
          >
            Aprobar y Liberar Pago
          </button>
          <button
            type="button"
            disabled={isPending}
            onClick={() => handleReview("request_changes")}
            className="rounded border px-3 py-1.5 text-xs font-medium disabled:opacity-50"
          >
            Solicitar Cambios
          </button>
        </div>
      )}

      {errorMsg && <p role="alert" className="text-xs text-red-600">{errorMsg}</p>}
    </div>
  );
}
`,
  },
  {
    path: "src/modules/reviews/schemas.ts",
    content: `import { z } from "zod";

export const submitReviewSchema = z
  .object({
    contractId: z.string().uuid(),
    rating: z.number().int().min(1, "Mínimo 1 estrella").max(5, "Máximo 5 estrellas"),
    comment: z.string().trim().min(10, "Comparte al menos 10 caracteres").max(1500),
  })
  .strict();
`,
  },
  {
    path: "src/modules/reviews/actions.ts",
    content: `"use server";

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

    revalidatePath(\`/contracts/\${parsed.data.contractId}\`);
    return {
      ok: true,
      data: { reviewId: data[0].review_id, publishedNow: data[0].published_now },
    };
  } catch (err) {
    return toActionError(err);
  }
}
`,
  },
  {
    path: "src/modules/notifications/service.ts",
    content: `import { createAdminSupabaseClient } from "@/lib/supabase/admin";

interface NotifyEventParams {
  recipientId: string;
  recipientEmail?: string;
  eventType: string;
  title: string;
  body: string;
  entityType: "project" | "proposal" | "contract" | "milestone" | "dispute";
  entityId: string;
}

export async function notifyEvent(params: NotifyEventParams) {
  const admin = createAdminSupabaseClient();

  await admin.from("notifications").insert({
    recipient_id: params.recipientId,
    event_type: params.eventType,
    title: params.title,
    body: params.body,
    entity_type: params.entityType,
    entity_id: params.entityId,
  });

  if (params.recipientEmail && process.env.RESEND_API_KEY) {
    await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: \`Bearer \${process.env.RESEND_API_KEY}\`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM ?? "no-reply@marketplace.bo",
        to: params.recipientEmail,
        subject: params.title,
        text: params.body,
      }),
    }).catch(() => undefined);
  }
}
`,
  },
  {
    path: "src/modules/admin/service.ts",
    content: `import type { SupabaseClient } from "@supabase/supabase-js";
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
      p_provider_tx_ref: \`VERIFIED_BY_\${adminUser.id.slice(0, 8)}\`,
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
`,
  },
  {
    path: "src/modules/reviews/__tests__/reviews-admin.test.ts",
    content: `import { describe, it, expect } from "vitest";
import { submitReviewSchema } from "../schemas";
import { validateDisputeSplitAmounts } from "@/modules/admin/service";
import { DomainError } from "@/lib/errors";

describe("Módulo 5 — Reseñas y Panel Admin", () => {
  it("rechaza calificaciones fuera de rango 1-5 o campos extra", () => {
    expect(
      submitReviewSchema.safeParse({
        contractId: "11111111-1111-1111-1111-111111111111",
        rating: 6,
        comment: "Excelente trabajo en todo momento.",
      }).success
    ).toBe(false);
  });

  it("exige cuadre exacto al centavo en resolución split de disputas", () => {
    expect(() => validateDisputeSplitAmounts(10000, 6000, 3000)).toThrow(DomainError);
    expect(() => validateDisputeSplitAmounts(10000, 6000, 4000)).not.toThrow();
  });
});
`,
  },
  {
    path: "src/components/reviews/ReviewForm.tsx",
    content: `"use client";

import { useState, useTransition } from "react";
import { submitReviewAction } from "@/modules/reviews/actions";

export function ReviewForm({ contractId }: { contractId: string }) {
  const [isPending, startTransition] = useTransition();
  const [rating, setRating] = useState(5);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isPending) return;
    setErrorMsg(null);
    const form = new FormData(e.currentTarget);

    startTransition(async () => {
      try {
        const res = await submitReviewAction({
          contractId,
          rating,
          comment: String(form.get("comment") ?? ""),
        });
        if (!res.ok) {
          setErrorMsg(res.error.message);
        } else {
          setStatusMsg(
            res.data.publishedNow
              ? "Reseña publicada. Ambas partes han completado su calificación."
              : "Reseña guardada. Se publicará cuando la otra parte califique o tras 14 días."
          );
        }
      } catch {
        setErrorMsg("Error de red al enviar la reseña.");
      }
    });
  };

  if (statusMsg) {
    return <p className="rounded-md border bg-muted p-3 text-sm">{statusMsg}</p>;
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3 rounded-lg border p-4">
      <div className="flex items-center gap-2">
        <span className="text-sm font-medium">Calificación:</span>
        {[1, 2, 3, 4, 5].map((star) => (
          <button
            key={star}
            type="button"
            onClick={() => setRating(star)}
            className={\`rounded border px-2 py-1 text-xs \${
              rating >= star ? "bg-amber-400 text-black" : "bg-background"
            }\`}
          >
            {star} ★
          </button>
        ))}
      </div>
      <textarea
        name="comment"
        rows={3}
        required
        placeholder="Describe tu experiencia trabajando en este contrato..."
        className="w-full rounded-md border px-3 py-2 text-sm"
      />
      {errorMsg && <p role="alert" className="text-xs text-red-600">{errorMsg}</p>}
      <button
        type="submit"
        disabled={isPending}
        className="rounded bg-foreground px-3 py-1.5 text-xs font-medium text-background disabled:opacity-50"
      >
        {isPending ? "Enviando..." : "Enviar Reseña"}
      </button>
    </form>
  );
}
`,
  },
];

for (const file of files) {
  const fullPath = path.resolve(process.cwd(), file.path);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, file.content, "utf8");
  console.log(`✔ Creado: ${file.path}`);
}

console.log(`\nTotal de archivos generados: ${files.length}`);