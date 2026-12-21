-- 060_landing_config.sql — configuración de medición de la landing.
--
-- Una fila por cuenta con los IDs de las herramientas de medición (píxel de
-- Meta, Google Analytics, Google Ads, Tag Manager) y qué eventos registrar.
-- La landing la lee por /api/external/landing/config, así cambiar un ID no
-- requiere tocar código ni volver a publicar la web.
--
-- Solo guarda identificadores públicos (los mismos que se ven en el HTML de
-- cualquier sitio). Los tokens (Conversions API) siguen en variables de
-- entorno, NUNCA acá.
--
-- last_test: resultado de la última "prueba en vivo" que la landing reporta
-- desde un navegador real.
--
-- Escrituras solo por service role desde las rutas (que exigen admin): por
-- eso no hay policies de INSERT/UPDATE/DELETE. Idempotente.

CREATE TABLE IF NOT EXISTS landing_config (
  account_id   UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  config       JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_test    JSONB,
  last_test_at TIMESTAMPTZ,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by   UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

ALTER TABLE landing_config ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS landing_config_select ON landing_config;

CREATE POLICY landing_config_select ON landing_config FOR SELECT USING (
  is_account_member(account_id, 'admin')
);
