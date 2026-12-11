-- Extensiones requeridas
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
