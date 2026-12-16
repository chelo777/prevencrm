-- ============================================================
-- 057_prospecting_companies.sql — Prospección de empresas (fase 1)
--
-- Spec: docs/superpowers/specs/2026-12-16-prospeccion-empresas-design.md
-- Plan: docs/superpowers/plans/2026-12-16-prospeccion-fase1.md
--
-- Módulo SEPARADO de contactos/deals: miles de empresas en frío no se
-- mezclan con los leads de Meta. Una empresa recién pasa a contacto + deal
-- (embudo "Corporativo") cuando se convierte desde la ficha.
--
-- Visibilidad (mismo criterio que 037):
--   owner/admin → ven y operan todo.
--   agent       → solo las empresas asignadas a él (assigned_agent_id).
-- Las escrituras automáticas (búsqueda, cron de enriquecimiento) corren con
-- service role y bypasean RLS. Los costos de treg solo los ve el admin.
--
-- Aditiva e idempotente.
-- ============================================================

-- ------------------------------------------------------------
-- Búsquedas (historial con costo)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS prospect_searches (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  query TEXT NOT NULL,
  rubro TEXT NOT NULL,
  zona TEXT NOT NULL,
  found INTEGER NOT NULL DEFAULT 0,
  inserted INTEGER NOT NULL DEFAULT 0,
  duplicates INTEGER NOT NULL DEFAULT 0,
  cost_micro INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_prospect_searches_account ON prospect_searches(account_id, created_at DESC);

-- ------------------------------------------------------------
-- Empresas
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS companies (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  search_id UUID REFERENCES prospect_searches(id) ON DELETE SET NULL,
  place_id TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT,
  industry TEXT,
  address TEXT,
  city TEXT,
  province TEXT,
  phone_e164 TEXT,
  phone_digits TEXT,
  phone_valid BOOLEAN NOT NULL DEFAULT false,
  website TEXT CHECK (website IS NULL OR website ~* '^https?://'),
  domain TEXT,
  rating NUMERIC(2,1) CHECK (rating IS NULL OR rating BETWEEN 0 AND 5),
  reviews INTEGER NOT NULL DEFAULT 0,
  is_claimed BOOLEAN NOT NULL DEFAULT false,
  whatsapp_public BOOLEAN NOT NULL DEFAULT false,
  employees_est INTEGER,
  employees_source TEXT,
  linkedin_url TEXT CHECK (linkedin_url IS NULL OR linkedin_url ~* '^https?://'),
  -- Mejor correo conocido (desnormalizado para listar/filtrar sin joins).
  best_email TEXT,
  best_email_status TEXT NOT NULL DEFAULT 'none'
    CHECK (best_email_status IN ('none','unknown','valid','risky','invalid')),
  priority INTEGER NOT NULL DEFAULT 0,
  stage TEXT NOT NULL DEFAULT 'nuevo'
    CHECK (stage IN ('nuevo','contactado','respondio','reunion','cliente','descartado')),
  assigned_agent_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  next_followup_at TIMESTAMPTZ,
  enrich_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (enrich_status IN ('pending','running','done','failed')),
  enrich_attempts INTEGER NOT NULL DEFAULT 0,
  enriched_at TIMESTAMPTZ,
  deal_id UUID REFERENCES deals(id) ON DELETE SET NULL,
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Dedupe: el place_id de Google es la clave; el teléfono (solo si es
-- válido, para que números basura no choquen entre sí), la segunda red.
CREATE UNIQUE INDEX IF NOT EXISTS uq_companies_account_place ON companies(account_id, place_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_companies_account_phone
  ON companies(account_id, phone_digits) WHERE phone_digits IS NOT NULL AND phone_valid;
-- Listado: admin (cuenta), agent (cuenta + asignado) y por etapa, todos
-- ordenados como la página (priority DESC, created_at DESC).
CREATE INDEX IF NOT EXISTS idx_companies_list ON companies(account_id, priority DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_companies_agent_list
  ON companies(account_id, assigned_agent_id, priority DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_companies_stage_list
  ON companies(account_id, stage, priority DESC, created_at DESC);
-- FKs con ON DELETE SET NULL: sin índice, borrar un deal/contacto/búsqueda
-- recorre companies entera.
CREATE INDEX IF NOT EXISTS idx_companies_deal    ON companies(deal_id)    WHERE deal_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_companies_contact ON companies(contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_companies_search  ON companies(search_id)  WHERE search_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_companies_pending ON companies(account_id, created_at)
  WHERE enrich_status = 'pending';
CREATE INDEX IF NOT EXISTS idx_companies_followup ON companies(account_id, next_followup_at)
  WHERE next_followup_at IS NOT NULL;

DROP TRIGGER IF EXISTS set_updated_at ON companies;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON companies
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ------------------------------------------------------------
-- Correos encontrados
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS company_emails (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'role' CHECK (kind IN ('role','person')),
  person_name TEXT,
  person_title TEXT,
  verify_status TEXT NOT NULL DEFAULT 'unknown'
    CHECK (verify_status IN ('unknown','valid','invalid','risky')),
  source TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_company_emails ON company_emails(company_id, lower(email));

-- ------------------------------------------------------------
-- Notas de la vendedora
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS company_notes (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_company_notes_company ON company_notes(company_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_company_notes_user ON company_notes(user_id);

-- ------------------------------------------------------------
-- Llamadas a treg (auditoría de costo + base del tope diario)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS prospect_treg_calls (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL,
  company_id UUID REFERENCES companies(id) ON DELETE SET NULL,
  search_id UUID REFERENCES prospect_searches(id) ON DELETE SET NULL,
  cost_micro INTEGER NOT NULL DEFAULT 0,
  call_id TEXT,
  ok BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_prospect_treg_calls_day
  ON prospect_treg_calls(account_id, created_at DESC) INCLUDE (cost_micro);
CREATE INDEX IF NOT EXISTS idx_treg_calls_company ON prospect_treg_calls(company_id) WHERE company_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_treg_calls_search  ON prospect_treg_calls(search_id)  WHERE search_id IS NOT NULL;

-- ------------------------------------------------------------
-- activity_log: traza de acciones sobre empresas
-- ------------------------------------------------------------
ALTER TABLE activity_log ADD COLUMN IF NOT EXISTS company_id UUID REFERENCES companies(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_activity_log_company ON activity_log(company_id) WHERE company_id IS NOT NULL;

-- ------------------------------------------------------------
-- RLS
-- ------------------------------------------------------------
ALTER TABLE prospect_searches   ENABLE ROW LEVEL SECURITY;
ALTER TABLE companies           ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_emails      ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_notes       ENABLE ROW LEVEL SECURITY;
ALTER TABLE prospect_treg_calls ENABLE ROW LEVEL SECURITY;

-- Búsquedas y costos: lectura solo admin. Escriben solo los endpoints con
-- service role (sin policy de INSERT/UPDATE/DELETE = denegado para usuarios).
DROP POLICY IF EXISTS prospect_searches_select ON prospect_searches;
CREATE POLICY prospect_searches_select ON prospect_searches FOR SELECT USING (
  is_account_member(account_id, 'admin')
  OR (is_account_member(account_id) AND created_by = (SELECT auth.uid()))
);
DROP POLICY IF EXISTS prospect_treg_calls_select ON prospect_treg_calls;
CREATE POLICY prospect_treg_calls_select ON prospect_treg_calls FOR SELECT USING (
  is_account_member(account_id, 'admin')
);

-- Empresas: admin todo; agent solo las asignadas. Se crean solo por service
-- role (la búsqueda); un usuario no inserta empresas a mano.
DROP POLICY IF EXISTS companies_select ON companies;
DROP POLICY IF EXISTS companies_update ON companies;
DROP POLICY IF EXISTS companies_delete ON companies;
CREATE POLICY companies_select ON companies FOR SELECT USING (
  is_account_member(account_id, 'admin')
  OR (is_account_member(account_id) AND assigned_agent_id = (SELECT auth.uid()))
);
CREATE POLICY companies_update ON companies FOR UPDATE USING (
  is_account_member(account_id, 'admin')
  OR (is_account_member(account_id, 'agent') AND assigned_agent_id = (SELECT auth.uid()))
) WITH CHECK (
  is_account_member(account_id, 'admin')
  OR (is_account_member(account_id, 'agent') AND assigned_agent_id = (SELECT auth.uid()))
);
CREATE POLICY companies_delete ON companies FOR DELETE USING (
  is_account_member(account_id, 'admin')
);

-- Hijas: cascadean por EXISTS sobre companies (sujeto a su RLS).
DROP POLICY IF EXISTS company_emails_select ON company_emails;
CREATE POLICY company_emails_select ON company_emails FOR SELECT USING (
  EXISTS (SELECT 1 FROM companies c WHERE c.id = company_emails.company_id)
);

DROP POLICY IF EXISTS company_notes_select ON company_notes;
DROP POLICY IF EXISTS company_notes_insert ON company_notes;
DROP POLICY IF EXISTS company_notes_delete ON company_notes;
CREATE POLICY company_notes_select ON company_notes FOR SELECT USING (
  EXISTS (SELECT 1 FROM companies c WHERE c.id = company_notes.company_id)
);
CREATE POLICY company_notes_insert ON company_notes FOR INSERT WITH CHECK (
  user_id = (SELECT auth.uid())
  AND is_account_member(account_id, 'agent')
  AND EXISTS (SELECT 1 FROM companies c WHERE c.id = company_notes.company_id AND c.account_id = company_notes.account_id)
);
CREATE POLICY company_notes_delete ON company_notes FOR DELETE USING (
  user_id = (SELECT auth.uid()) OR is_account_member(account_id, 'admin')
);

-- ------------------------------------------------------------
-- Privilegios por columna
--
-- La RLS es por FILA: sin esto, un agent con su JWT y la anon key podría
-- hacer PATCH directo por PostgREST sobre cualquier columna de sus empresas
-- (enrich_status para forzar gasto en treg, deal_id/contact_id ajenos,
-- website con javascript:, priority…). Mismo criterio que 041 con
-- raw_payload. Solo se exponen las columnas que tocan los endpoints; el
-- resto lo escriben la búsqueda, el cron y la conversión con service role.
-- ------------------------------------------------------------
REVOKE INSERT, UPDATE, DELETE ON public.companies FROM anon, authenticated;
GRANT UPDATE (stage, next_followup_at, whatsapp_public, employees_est,
              employees_source, assigned_agent_id) ON public.companies TO authenticated;
GRANT DELETE ON public.companies TO authenticated;  -- la RLS lo limita a admin

REVOKE ALL ON public.company_emails, public.company_notes,
              public.prospect_searches, public.prospect_treg_calls FROM anon, authenticated;
GRANT SELECT ON public.company_emails, public.prospect_searches, public.prospect_treg_calls TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.company_notes TO authenticated;

-- ------------------------------------------------------------
-- activity_log: company_id solo de una empresa visible de la misma cuenta
-- (si no, se podía ensuciar el historial de empresas ajenas y la FK
-- delataba si un UUID existía en otra cuenta). Conserva las condiciones de 040.
-- ------------------------------------------------------------
DROP POLICY IF EXISTS activity_log_insert ON activity_log;
CREATE POLICY activity_log_insert ON activity_log FOR INSERT WITH CHECK (
  is_account_member(account_id) AND user_id = (SELECT auth.uid())
  AND (company_id IS NULL OR EXISTS (
    SELECT 1 FROM companies c
    WHERE c.id = activity_log.company_id AND c.account_id = activity_log.account_id))
);

-- El historial de una empresa visible se ve completo (incluida la
-- asignación que hizo el admin). Se suma a activity_log_select de 040.
DROP POLICY IF EXISTS activity_log_select_company ON activity_log;
CREATE POLICY activity_log_select_company ON activity_log FOR SELECT USING (
  company_id IS NOT NULL
  AND is_account_member(account_id)
  AND EXISTS (SELECT 1 FROM companies c WHERE c.id = activity_log.company_id)
);

-- ------------------------------------------------------------
-- Cron: cuentas con empresas pendientes (DISTINCT real, sin el LIMIT que
-- podía dejar cuentas afuera). Solo service role.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.accounts_with_pending_companies()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT DISTINCT account_id FROM companies WHERE enrich_status = 'pending' $$;
REVOKE ALL ON FUNCTION public.accounts_with_pending_companies() FROM PUBLIC, anon, authenticated;
