-- ============================================================
-- 063 — Diseño de los correos de prospección
--
-- Una fila por cuenta con formato, fuente, firma y tamaño del pie. Sin fila
-- (o con {}) los correos salen en texto plano, igual que antes.
-- Validación y valores por defecto: src/lib/outreach/email-style.ts.
--
-- Escrituras solo por service role desde la ruta (que exige admin).
-- Idempotente.
-- ============================================================

CREATE TABLE IF NOT EXISTS outreach_email_settings (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  config     JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

ALTER TABLE outreach_email_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS outreach_email_settings_select ON outreach_email_settings;
CREATE POLICY outreach_email_settings_select ON outreach_email_settings FOR SELECT USING (
  is_account_member(account_id)
);

REVOKE ALL ON public.outreach_email_settings FROM anon, authenticated;
GRANT SELECT ON public.outreach_email_settings TO authenticated;

-- Con qué formato salió cada correo (para comparar respuestas).
ALTER TABLE outreach_messages ADD COLUMN IF NOT EXISTS format TEXT NOT NULL DEFAULT 'text';
