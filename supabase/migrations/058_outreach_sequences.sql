-- ============================================================
-- 058 — Prospección de empresas, fase 2: envío automático de correos
--
-- Secuencias de correos (pasos con espera en días), inscripción de
-- empresas, registro de cada correo enviado, bajas y estado de la casilla.
--
-- La casilla del piloto (empresas@prevencion-salud.com) se configura por
-- variables de entorno (OUTREACH_SMTP_*), no en la base: no hay
-- credenciales acá.
--
-- Escrituras: solo endpoints y crons con service role (sin policy de
-- INSERT/UPDATE/DELETE = denegado para usuarios; mismo criterio que 057).
-- ============================================================

-- ------------------------------------------------------------
-- Secuencias y pasos
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS email_sequences (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_email_sequences_account ON email_sequences(account_id, created_at DESC);

CREATE TABLE IF NOT EXISTS sequence_steps (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  sequence_id UUID NOT NULL REFERENCES email_sequences(id) ON DELETE CASCADE,
  position SMALLINT NOT NULL CHECK (position BETWEEN 1 AND 10),
  -- Días de espera desde el paso anterior (el primero, desde la inscripción).
  wait_days SMALLINT NOT NULL DEFAULT 0 CHECK (wait_days BETWEEN 0 AND 60),
  subject TEXT NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 200),
  body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 5000),
  UNIQUE (sequence_id, position)
);

-- ------------------------------------------------------------
-- Inscripciones: una empresa + un correo en una secuencia
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS outreach_enrollments (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  sequence_id UUID NOT NULL REFERENCES email_sequences(id) ON DELETE CASCADE,
  email TEXT NOT NULL CHECK (char_length(email) BETWEEN 3 AND 320),
  -- Próximo paso a enviar (position). Pasado el último → finished.
  next_step SMALLINT NOT NULL DEFAULT 1,
  next_send_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','sending','replied','bounced','unsubscribed','stopped','finished','failed')),
  stop_reason TEXT,
  enrolled_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  last_sent_at TIMESTAMPTZ,
  replied_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Una sola inscripción viva por empresa.
CREATE UNIQUE INDEX IF NOT EXISTS uq_outreach_enrollments_live
  ON outreach_enrollments(company_id) WHERE status IN ('active','sending');
CREATE INDEX IF NOT EXISTS idx_outreach_enrollments_due
  ON outreach_enrollments(next_send_at) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_outreach_enrollments_company
  ON outreach_enrollments(company_id, created_at DESC);

-- ------------------------------------------------------------
-- Correos enviados
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS outreach_messages (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  enrollment_id UUID NOT NULL REFERENCES outreach_enrollments(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  step_position SMALLINT NOT NULL,
  -- Message-ID propio (sin <>): llave para emparejar respuestas y rebotes.
  message_id TEXT NOT NULL UNIQUE,
  from_email TEXT NOT NULL,
  to_email TEXT NOT NULL,          -- destinatario real de la empresa
  delivered_to TEXT NOT NULL,      -- a dónde salió de verdad (≠ en modo prueba)
  test_mode BOOLEAN NOT NULL DEFAULT false,
  subject TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sent','bounced','replied')),
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_outreach_messages_day ON outreach_messages(from_email, sent_at DESC);
CREATE INDEX IF NOT EXISTS idx_outreach_messages_enrollment ON outreach_messages(enrollment_id, step_position);
CREATE INDEX IF NOT EXISTS idx_outreach_messages_company ON outreach_messages(company_id, sent_at DESC);

-- ------------------------------------------------------------
-- Bajas: bloquean para siempre en toda la cuenta
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS email_suppressions (
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  email TEXT NOT NULL CHECK (email = lower(email)),
  reason TEXT NOT NULL CHECK (reason IN ('unsubscribe','bounce','manual')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, email)
);

-- ------------------------------------------------------------
-- Estado de la casilla de envío (una fila por dirección)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS outreach_mailbox_state (
  address TEXT PRIMARY KEY,
  next_send_after TIMESTAMPTZ,       -- espaciado aleatorio entre envíos
  imap_uidvalidity BIGINT,           -- lectura incremental por IMAP
  imap_last_uid BIGINT NOT NULL DEFAULT 0,
  paused_reason TEXT,                -- pausa automática si el SMTP rechaza la cuenta
  paused_at TIMESTAMPTZ,
  last_send_run_at TIMESTAMPTZ,
  last_send_error TEXT,
  last_inbox_run_at TIMESTAMPTZ,
  last_inbox_error TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------
-- Notificaciones: aviso de respuesta de una empresa
-- ------------------------------------------------------------
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS company_id UUID REFERENCES companies(id) ON DELETE CASCADE;

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'public.notifications'::regclass AND contype = 'c'
             AND pg_get_constraintdef(oid) ILIKE '%type%'
  LOOP
    EXECUTE format('ALTER TABLE notifications DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE notifications
  ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'lead_assigned', 'lead_reclaimed', 'company_replied'));

-- ------------------------------------------------------------
-- RLS
-- ------------------------------------------------------------
ALTER TABLE email_sequences        ENABLE ROW LEVEL SECURITY;
ALTER TABLE sequence_steps         ENABLE ROW LEVEL SECURITY;
ALTER TABLE outreach_enrollments   ENABLE ROW LEVEL SECURITY;
ALTER TABLE outreach_messages      ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_suppressions     ENABLE ROW LEVEL SECURITY;
ALTER TABLE outreach_mailbox_state ENABLE ROW LEVEL SECURITY;

-- Secuencias: las ve cualquier miembro (para elegir al inscribir).
DROP POLICY IF EXISTS email_sequences_select ON email_sequences;
CREATE POLICY email_sequences_select ON email_sequences FOR SELECT USING (
  is_account_member(account_id)
);
DROP POLICY IF EXISTS sequence_steps_select ON sequence_steps;
CREATE POLICY sequence_steps_select ON sequence_steps FOR SELECT USING (
  is_account_member(account_id)
);

-- Inscripciones y correos: siguen la visibilidad de la empresa (admin todo,
-- agent solo las asignadas) vía la RLS de companies.
DROP POLICY IF EXISTS outreach_enrollments_select ON outreach_enrollments;
CREATE POLICY outreach_enrollments_select ON outreach_enrollments FOR SELECT USING (
  EXISTS (SELECT 1 FROM companies c WHERE c.id = outreach_enrollments.company_id)
);
DROP POLICY IF EXISTS outreach_messages_select ON outreach_messages;
CREATE POLICY outreach_messages_select ON outreach_messages FOR SELECT USING (
  EXISTS (SELECT 1 FROM companies c WHERE c.id = outreach_messages.company_id)
);

-- Bajas: solo admin.
DROP POLICY IF EXISTS email_suppressions_select ON email_suppressions;
CREATE POLICY email_suppressions_select ON email_suppressions FOR SELECT USING (
  is_account_member(account_id, 'admin')
);

-- outreach_mailbox_state: sin policies → solo service role.

REVOKE ALL ON public.email_sequences, public.sequence_steps, public.outreach_enrollments,
              public.outreach_messages, public.email_suppressions, public.outreach_mailbox_state
  FROM anon, authenticated;
GRANT SELECT ON public.email_sequences, public.sequence_steps, public.outreach_enrollments,
                public.outreach_messages, public.email_suppressions
  TO authenticated;
