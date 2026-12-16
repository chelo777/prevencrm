# Prospección de empresas para planes corporativos — diseño

Fecha: 2026-12-16 · Estado: aprobado por secciones en conversación, pendiente de revisión final

## Objetivo

Sumar a prevencrm un módulo para encontrar empresas y PyMEs con empleados, contactarlas
por correo con secuencias automáticas y convertir las que responden en oportunidades del
embudo "Corporativo". El motor de búsqueda y enriquecimiento es **treg** (treg.to). Se
reutiliza lo útil del proyecto `prospector-crm` (ver "Qué se reutiliza").

Piloto: una sola vendedora (Ale), con una casilla Google Workspace en @prevencion-salud.com.

## Alcance y fases

| Fase | Contenido | Resultado |
|---|---|---|
| 1 | Módulo Empresas: búsqueda con treg, enriquecimiento, bandeja `/empresas`, ficha, etapas, embudo Corporativo | Se buscan y trabajan empresas a mano (llamar, correo desde el propio cliente, WhatsApp si es público) |
| 2 | Envío automático con secuencias + lectura de respuestas + bajas | Las empresas reciben 3 correos y las que responden pasan solas al embudo Corporativo |
| 3 | Métricas: respuesta por rubro, zona, secuencia y paso | Saber qué mensaje y qué rubro funciona |

Fuera de alcance: WhatsApp automático a empresas, rastreo de aperturas, compra de bases.

## Qué se reutiliza de prospector-crm

| Pieza | Origen | Destino |
|---|---|---|
| Mapeo de un resultado de Google Maps a empresa (`aLead`) | `lib/treg.mjs` | `src/lib/prospecting/maps.ts` |
| Dedupe por place_id / teléfono / nombre+dirección | `lib/leads.mjs` (`clave`) | `src/lib/prospecting/dedupe.ts` + índice único en DB |
| Prioridad automática | `lib/leads.mjs` (`prioridad`) | `src/lib/prospecting/priority.ts`, reponderada para corporativo |
| Etapas + seguimiento a N días + "para seguir hoy" | `lib/leads.mjs` (`actualizarLead`) | lógica de etapas del módulo |
| Historial de búsquedas con costo | `datos/busquedas.json` | tabla `prospect_searches` |
| Modal de búsqueda rubro + zona, KPIs, embudo, exportar CSV | `crm/index.html` | componentes React de `/empresas` |

Se descarta: almacenamiento JSON, servidor local, CLI de treg con login interactivo
(se usa la API HTTP con token de servidor), la UI en un solo HTML y `lib/paises.mjs`
(prevencrm ya tiene `normalizeArgentinePhone`, sin la falla del "15" en medio).

## treg

- API HTTP: `https://treg.to/call/<endpoint-id>`, header `X-Treg-Token`. Token en env
  `TREG_TOKEN` (nunca en DB). Tope por llamada con `X-Treg-Route-Max-Cost`.
- Endpoints previstos (precios del catálogo al 2026-12-16, por éxito):
  - Búsqueda: `treg.google.serp.maps` (~US$ 0,0003)
  - Datos de empresa y empleados: `treg.companies.enrich` (~US$ 0,0007)
  - Correos de rol de un dominio: `icypeas.companies.emails.role` (~US$ 0,02)
  - Correos de un dominio: `anymailfinder.companies.emails.list` (~US$ 0,02)
  - Verificación: `treg.people.email.verify` (~US$ 0,0008)
- Riesgos: treg está en "early access" sin SLA; sus términos prohíben usarlo para correo
  masivo no solicitado y exigen respetar los términos de cada proveedor. Nada crítico se
  guarda solo en treg. Cobertura de "empleados" para PyMEs argentinas: **sin verificar**;
  se mide en el piloto (ver Validaciones).
- Puerto/adaptador como en leads: `TregClient` (interfaz) + adaptador HTTP + fake en tests.

## Datos

Migración **057** (fase 1). Todas las tablas con `account_id`, RLS por `is_account_member`
y, para `agent`, acceso solo a lo asignado (mismo criterio que 037).

- `prospect_searches`: rubro, zona, provincia, encontrados, nuevos, repetidos, `cost_usd`,
  `created_by`, `created_at`.
- `companies`: `place_id` (único por cuenta), nombre, rubro, dirección, ciudad, provincia,
  teléfono normalizado, tipo de teléfono, `whatsapp_public` (bool), web, dominio, rating,
  reseñas, `employees_est`, `employees_source`, `linkedin_url`, `priority`, `stage`,
  `assigned_agent_id`, `next_followup_at`, `notes`, `enrich_status`
  (`pending|done|failed`), `deal_id` (al convertirse), `search_id`, timestamps.
- `company_emails`: `company_id`, email, tipo (`role|person`), nombre y cargo si hay,
  `verify_status` (`unknown|valid|invalid|risky`), fuente.
- Embudo nuevo **"Corporativo"** con sus etapas (se crea en la migración o desde la UI).

Migración **058** (fase 2):

- `mailboxes`: usuario dueño, dirección, host/puerto SMTP e IMAP, credencial cifrada
  (AES-256-GCM con `ENCRYPTION_KEY`, como los tokens de WhatsApp), dirección oficial de
  respuesta, `daily_limit`, `warmup_started_at`, `active`.
- `email_sequences`, `sequence_steps` (orden, días de espera, asunto, cuerpo con variables).
- `outreach_enrollments`: empresa, email elegido, secuencia, casilla, paso actual,
  `next_send_at`, `status` (`active|replied|bounced|unsubscribed|stopped|finished`).
- `outreach_messages`: enrollment, paso, `message_id` propio, `sent_at`, estado.
- `email_suppressions`: email, motivo, fecha. Bloquea para siempre en toda la cuenta.

Próxima migración libre tras este diseño: 059. (La 056 sigue sin aplicar en producción.)

## Flujos

### Búsqueda y enriquecimiento (fase 1)

1. La vendedora busca "estudios contables en Córdoba" → `POST /api/prospecting/search`
   llama a treg, inserta sin repetidos (`ON CONFLICT DO NOTHING` sobre `place_id`) y
   registra la búsqueda con su costo.
2. Cron `/api/prospecting/enrich` (cada 5 min, mismo patrón `x-cron-secret`) toma
   empresas `pending` por tandas: datos y empleados → correos de rol del dominio →
   verificación → recalcula prioridad.
3. **Tope de gasto diario** en US$ por cuenta (configurable); al llegar, el cron se
   detiene hasta el día siguiente y la UI lo muestra.

### Bandeja `/empresas` (fase 1)

- Filtros: etapa, rubro, zona, rango de empleados, "tiene correo verificado",
  "WhatsApp público", asignada. Un solo módulo de filtro compartido por la página y las
  acciones masivas (mismo patrón que `lead-filter.ts`).
- Paginada en el servidor, columnas mínimas (presupuesto de egress de Supabase Free).
- Ficha: datos, correos, notas, historial, acciones (correo, llamar, WhatsApp solo si es
  público o ya respondió). Escrituras por endpoint durable (`durable-write`).
- Mobile: tarjetas, filtros detrás de botón, áreas táctiles de 44px (como `/leads`).

### Envío (fase 2)

- Casilla de Ale en Google Workspace, conectada por SMTP/IMAP con contraseña de
  aplicación (requiere verificación en dos pasos en la cuenta).
- Secuencia de 3 pasos (día 0, 3 y 8), textos editables con `{empresa}`, `{rubro}`,
  `{ciudad}`, `{vendedora}`.
- Cron de envío: solo lunes a viernes 9–18 (hora AR), espaciado aleatorio entre envíos,
  respeta el tope diario de la casilla y la rampa de calentamiento (≈10/día subiendo a
  30–50 en 2–3 semanas).
- Correo en texto simple, sin pixel de apertura, un solo enlace + enlace de baja.
  Encabezados: `Reply-To` con la casilla oficial de la vendedora (@prevencionsalud.com.ar)
  **y** la casilla de envío; `List-Unsubscribe` + `List-Unsubscribe-Post` (un clic);
  `Message-ID` propio.
- Pie legal (Ley 25.326): origen del dato (fuentes públicas) y enlace de baja.
- Página pública `/baja/<token>` (sumar a `PUBLIC_ROUTES`): da de baja sin login y agrega a
  `email_suppressions`.

### Respuestas (fase 2)

- Cron `/api/outreach/inbox` cada 5 min: lee por IMAP la casilla de envío, empareja por
  `In-Reply-To`/`References` contra `outreach_messages.message_id` (respaldo: remitente).
- Respuesta real → enrollment `replied`, empresa a etapa "respondió", se crea contacto +
  deal en el embudo Corporativo, notificación in-app + push a la vendedora.
- Respuesta automática (`Auto-Submitted`, `X-Autoreply`, asuntos típicos) → no cuenta;
  pausa el paso siguiente unos días.
- Rebote (DSN de mailer-daemon) → email `invalid`, enrollment `bounced`.
- Todo queda en `activity_log`.

## Manejo de errores

- treg caído o sin saldo: la búsqueda devuelve el error claro a la UI; el enriquecimiento
  deja la empresa `pending` y reintenta en el ciclo siguiente; tras N fallos, `failed`.
- SMTP rechaza o la casilla se bloquea: se pausa la casilla (`active = false`) y se avisa
  al admin; no se reintenta en loop.
- IMAP inaccesible: se registra la corrida fallida (como `lead_sync_runs`) y se avisa.
- Nunca se envía a un correo en `email_suppressions` ni marcado `invalid`.

## Tests

- Vitest con fakes (`FakeTregClient`, repositorio en memoria), como el módulo de leads:
  mapeo de Maps, dedupe, prioridad, tope de gasto, rampa de calentamiento, ventana horaria,
  armado de encabezados, emparejado de respuestas, detección de auto-respuestas y rebotes,
  supresión.
- Scope por rol con test propio (un `agent` solo opera sobre lo asignado).

## Prerrequisitos (los hace el usuario)

1. Cuenta de treg y token de servidor → `TREG_TOKEN` en Dokploy.
2. Google Workspace en prevencion-salud.com con la casilla de Ale, verificación en dos
   pasos y contraseña de aplicación.
3. Acceso al DNS de prevencion-salud.com para MX de Google, SPF, DKIM y DMARC (`p=none`
   al inicio).
4. La casilla oficial de Ale en @prevencionsalud.com.ar para el `Reply-To`.

## Validaciones del piloto

- Cobertura real de empleados y correos en 20 empresas argentinas antes de priorizar por
  tamaño.
- Que responder a dos direcciones en `Reply-To` funcione en Gmail, Outlook y apps de
  celular; si no, pasar a copia (CC) a la casilla de envío.
- Llegada a bandeja de entrada (no spam) con casillas de prueba en Gmail y Outlook.

## Decisiones tomadas

- Módulo separado (opción A), no mezclar con contactos/deals hasta que la empresa responde.
- Envío automático con secuencias (opción B) desde casillas reales Google Workspace, no
  desde servicios transaccionales (Resend/Postmark/SendGrid prohíben correo en frío).
- WhatsApp a empresas solo manual, solo con número publicado o tras respuesta, idealmente
  desde un número distinto al de los leads de Meta.
