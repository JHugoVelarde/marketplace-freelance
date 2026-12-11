-- 1. Políticas RLS complementarias para project_skills y freelancer_skills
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
