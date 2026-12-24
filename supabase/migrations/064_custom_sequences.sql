-- ============================================================
-- 064 — Secuencias personalizadas para empresas
--
-- Además de correos, una secuencia puede tener tareas para el asesor y
-- cambios de etapa; cada paso puede llevar una condición; y puede inscribir
-- empresas sola según un filtro. Aditiva e idempotente: las secuencias que
-- ya existen quedan igual (todos sus pasos son 'email', inicio manual).
-- ============================================================

ALTER TABLE email_sequences ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE email_sequences ADD COLUMN IF NOT EXISTS trigger_type TEXT NOT NULL DEFAULT 'manual'
  CHECK (trigger_type IN ('manual', 'auto'));
-- Mismas claves que la URL de /empresas (rubro, ciudad, emp, wa).
ALTER TABLE email_sequences ADD COLUMN IF NOT EXISTS entry_filter JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE email_sequences ADD COLUMN IF NOT EXISTS daily_enroll_cap SMALLINT NOT NULL DEFAULT 20
  CHECK (daily_enroll_cap BETWEEN 1 AND 100);
ALTER TABLE email_sequences ADD COLUMN IF NOT EXISTS last_auto_enroll_at TIMESTAMPTZ;

ALTER TABLE sequence_steps ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'email'
  CHECK (kind IN ('email', 'task', 'set_stage'));
ALTER TABLE sequence_steps ADD COLUMN IF NOT EXISTS config JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE sequence_steps ADD COLUMN IF NOT EXISTS condition JSONB;
ALTER TABLE sequence_steps ALTER COLUMN subject DROP NOT NULL;
ALTER TABLE sequence_steps ALTER COLUMN body DROP NOT NULL;
ALTER TABLE sequence_steps DROP CONSTRAINT IF EXISTS sequence_steps_email_content;
ALTER TABLE sequence_steps ADD CONSTRAINT sequence_steps_email_content
  CHECK (kind <> 'email' OR (subject IS NOT NULL AND body IS NOT NULL));

-- Correos enviados ≠ pasos avanzados cuando hay tareas en el medio.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'outreach_enrollments' AND column_name = 'emails_sent') THEN
    ALTER TABLE outreach_enrollments ADD COLUMN emails_sent SMALLINT NOT NULL DEFAULT 0;
    UPDATE outreach_enrollments SET emails_sent = GREATEST(next_step - 1, 0);
  END IF;
END $$;
ALTER TABLE outreach_enrollments ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'manual'
  CHECK (source IN ('manual', 'auto'));

CREATE OR REPLACE FUNCTION public.sync_company_outreach()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE companies SET
    outreach_status = NEW.status,
    outreach_sequence_id = NEW.sequence_id,
    outreach_sent = NEW.emails_sent,
    outreach_next_at = CASE WHEN NEW.status IN ('active', 'sending') THEN NEW.next_send_at ELSE NULL END
  WHERE id = NEW.company_id;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.sync_company_outreach() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_sync_company_outreach ON outreach_enrollments;
CREATE TRIGGER trg_sync_company_outreach
  AFTER INSERT OR UPDATE OF status, sequence_id, next_step, next_send_at, emails_sent ON outreach_enrollments
  FOR EACH ROW EXECUTE FUNCTION public.sync_company_outreach();

-- Aviso de tarea de una secuencia.
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'lead_assigned', 'lead_reclaimed', 'company_replied', 'company_task'));

-- Guardar una secuencia con sus pasos en UNA transacción. Antes se borraban
-- los pasos y se insertaban aparte: si fallaba lo segundo, las empresas en
-- curso quedaban sin próximo paso y se daban por terminadas.
CREATE OR REPLACE FUNCTION public.save_email_sequence(
  p_account UUID, p_id UUID, p_user UUID, p_meta JSONB, p_steps JSONB
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id UUID := p_id;
BEGIN
  IF jsonb_typeof(p_steps) <> 'array' OR jsonb_array_length(p_steps) = 0 THEN
    RAISE EXCEPTION 'La secuencia no tiene pasos';
  END IF;
  IF v_id IS NULL THEN
    INSERT INTO email_sequences (account_id, name, description, active, trigger_type, entry_filter, daily_enroll_cap, created_by)
    VALUES (p_account, p_meta->>'name', p_meta->>'description', (p_meta->>'active')::boolean, p_meta->>'trigger_type',
            COALESCE(p_meta->'entry_filter', '{}'::jsonb), (p_meta->>'daily_enroll_cap')::smallint, p_user)
    RETURNING id INTO v_id;
  ELSE
    UPDATE email_sequences SET
      name = p_meta->>'name',
      description = p_meta->>'description',
      active = (p_meta->>'active')::boolean,
      trigger_type = p_meta->>'trigger_type',
      entry_filter = COALESCE(p_meta->'entry_filter', '{}'::jsonb),
      daily_enroll_cap = (p_meta->>'daily_enroll_cap')::smallint,
      updated_at = now()
    WHERE id = v_id AND account_id = p_account;
    IF NOT FOUND THEN RETURN NULL; END IF;
    DELETE FROM sequence_steps WHERE sequence_id = v_id;
  END IF;

  INSERT INTO sequence_steps (account_id, sequence_id, position, wait_days, kind, subject, body, config, condition)
  SELECT p_account, v_id, t.ord::smallint, (t.s->>'wait_days')::smallint, t.s->>'kind',
         t.s->>'subject', t.s->>'body', COALESCE(t.s->'config', '{}'::jsonb),
         NULLIF(t.s->'condition', 'null'::jsonb)
  FROM jsonb_array_elements(p_steps) WITH ORDINALITY AS t(s, ord);
  RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public.save_email_sequence(UUID, UUID, UUID, JSONB, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_email_sequence(UUID, UUID, UUID, JSONB, JSONB) TO service_role;
