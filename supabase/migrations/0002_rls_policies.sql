-- Restricción física: máximo 1 propuesta aceptada por proyecto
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
