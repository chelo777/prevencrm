-- ============================================================
-- 059 — Estado de la secuencia de correos en la empresa
--
-- Copia en companies el estado de su inscripción más reciente para poder
-- listar, filtrar y contar el embudo de /empresas sin joins (egress de
-- Supabase Free). Lo mantiene un trigger sobre outreach_enrollments: el
-- código de envío/lectura no tiene que acordarse de actualizarlo.
--
-- Estas columnas NO se exponen a UPDATE de authenticated (ver 057): solo
-- las escribe el trigger.
-- ============================================================

ALTER TABLE companies ADD COLUMN IF NOT EXISTS outreach_status TEXT;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS outreach_sequence_id UUID REFERENCES email_sequences(id) ON DELETE SET NULL;
-- Correos ya enviados de la secuencia.
ALTER TABLE companies ADD COLUMN IF NOT EXISTS outreach_sent SMALLINT NOT NULL DEFAULT 0;
-- Próximo envío (solo mientras la secuencia está en curso).
ALTER TABLE companies ADD COLUMN IF NOT EXISTS outreach_next_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_companies_outreach
  ON companies(account_id, outreach_status) WHERE outreach_status IS NOT NULL;

CREATE OR REPLACE FUNCTION public.sync_company_outreach()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE companies SET
    outreach_status = NEW.status,
    outreach_sequence_id = NEW.sequence_id,
    outreach_sent = GREATEST(NEW.next_step - 1, 0),
    outreach_next_at = CASE WHEN NEW.status IN ('active', 'sending') THEN NEW.next_send_at ELSE NULL END
  WHERE id = NEW.company_id;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.sync_company_outreach() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_sync_company_outreach ON outreach_enrollments;
CREATE TRIGGER trg_sync_company_outreach
  AFTER INSERT OR UPDATE OF status, sequence_id, next_step, next_send_at ON outreach_enrollments
  FOR EACH ROW EXECUTE FUNCTION public.sync_company_outreach();

-- Relleno: la inscripción más reciente de cada empresa.
UPDATE companies c SET
  outreach_status = e.status,
  outreach_sequence_id = e.sequence_id,
  outreach_sent = GREATEST(e.next_step - 1, 0),
  outreach_next_at = CASE WHEN e.status IN ('active', 'sending') THEN e.next_send_at ELSE NULL END
FROM (
  SELECT DISTINCT ON (company_id) company_id, status, sequence_id, next_step, next_send_at
  FROM outreach_enrollments
  ORDER BY company_id, created_at DESC
) e
WHERE e.company_id = c.id;
