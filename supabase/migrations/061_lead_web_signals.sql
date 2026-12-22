-- 061_lead_web_signals.sql — señales de la visita de un lead de la landing.
--
-- Para que Meta reconozca a la persona cuando el CRM le informa el pedido de
-- cotización (Conversions API) y, después, sus cambios de etapa: cookies del
-- píxel (_fbp/_fbc), IP, navegador y página. Una fila por lead web.
--
-- Va en tabla aparte y no en `leads` a propósito: IP y navegador son datos
-- personales que ningún asesor necesita ver. RLS activada y SIN policies:
-- solo lee y escribe el service role (ingreso del pedido y cron de CAPI).
--
-- No guarda respuestas del formulario. Idempotente.

CREATE TABLE IF NOT EXISTS lead_web_signals (
  lead_id    UUID PRIMARY KEY REFERENCES leads(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  fbp        TEXT,
  fbc        TEXT,
  client_ip  TEXT,
  user_agent TEXT,
  source_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE lead_web_signals ENABLE ROW LEVEL SECURITY;
