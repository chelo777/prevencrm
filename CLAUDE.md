# wacrm — WhatsApp CRM Template

> Self-hostable CRM para WhatsApp Business API: inbox compartido, contactos, pipelines de ventas, broadcasts, automaciones sin código, flows visuales y módulo de leads desde Meta.

---

## IMPORTANTE: Next.js 16 no es el Next.js que conocés

Esta versión tiene breaking changes. Antes de escribir código que toque App Router, Server Components, o cualquier API de Next.js, leé:

```
node_modules/next/dist/docs/
```

Las convenciones de archivos, el manejo de `cookies()`, `headers()`, y el ciclo de vida de componentes son distintos a versiones anteriores.

---

## Stack

| Capa | Tecnología |
|------|------------|
| Framework | Next.js 16 (App Router), React 19, TypeScript strict |
| Base de datos | Supabase: Postgres + Auth + Storage + Realtime + RLS |
| Estilos | Tailwind v4 (config en CSS, no en tailwind.config.ts — ese archivo no existe) |
| WhatsApp | Meta Cloud API (Business API oficial) |
| Charts | Recharts + wrappers custom en `src/components/tremor/` |
| Flows | `@xyflow/react` (canvas visual) + `@dagrejs/dagre` (auto-layout) |
| Testing | Vitest |
| Cliente Supabase | `@supabase/ssr` (`createBrowserClient` / `createServerClient`) |

---

## Arrancar en local

```bash
cd prevencrm
npm install
cp .env.local.example .env.local   # rellenar vars (ver más abajo)
# Añadir también las vars de .env.leads.example si vas a probar leads
npm run dev                         # http://localhost:3000
```

### Variables de entorno mínimas

| Variable | De dónde sacarla |
|----------|-----------------|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase → Project Settings → API |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | ídem |
| `SUPABASE_SERVICE_ROLE_KEY` | ídem (¡nunca exponer en cliente!) |
| `ENCRYPTION_KEY` | `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `META_APP_SECRET` | Meta for Developers → App Settings → Basic |

### Variables opcionales / por feature

- `AUTOMATION_CRON_SECRET` — necesario para pasos Wait en automaciones
- `META_APP_ID` — necesario para templates con header de imagen
- `WHATSAPP_TEMPLATES_DRY_RUN=true` — saltar llamada real a Meta en dev
- `LEADS_CRON_SECRET` — cron de ingesta de leads (cae a `AUTOMATION_CRON_SECRET` si no está)
- `GOOGLE_SERVICE_ACCOUNT_JSON` — JSON completo del service account (lectura de Google Sheets)
- `META_LEADS_ACCESS_TOKEN` — token de SYSTEM USER para fuentes meta_api (leads directo de la Graph API, ¡NUNCA en DB!)
- `META_CAPI_ACCESS_TOKEN` — token de Meta Conversions API (¡NUNCA en DB!)
- `META_LANDING_CAPI_ACCESS_TOKEN` — token de Conversions API del píxel de la LANDING (¡NUNCA en DB!). Distinto del anterior: aquel es del conjunto de datos de los formularios
- `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` — par Web Push para notificaciones PWA (`npx web-push generate-vapid-keys`); sin ellas el push es no-op
- `VAPID_SUBJECT` — contacto del emisor push (`mailto:...`), opcional
- `TREG_TOKEN` / `TREG_ORG` — token de equipo de treg.to y slug del equipo (prospección de empresas; ¡NUNCA en DB!)
- `PROSPECTING_DAILY_CAP_USD` — tope de gasto diario en treg por cuenta (default 2)
- `PROSPECTING_CRON_SECRET` — cron de enriquecimiento de empresas. Propio y obligatorio: NO cae a otros secretos (el cron gasta plata en treg)
- `OUTREACH_SMTP_USER` / `OUTREACH_SMTP_APP_PASSWORD` — casilla de envío de prospección (Google Workspace) y su contraseña de aplicación (¡NUNCA en DB!)
- `OUTREACH_FROM_ADDRESS` — remitente visible si se envía desde un alias de la casilla (p. ej. el dominio nuevo); el inicio de sesión sigue siendo `OUTREACH_SMTP_USER`. El alias tiene que estar en "Enviar como" de Gmail
- `OUTREACH_REPLY_TO` — casilla oficial de la asesora; va en Reply-To junto con la de envío
- `OUTREACH_TEST_MODE` (default **true**) / `OUTREACH_TEST_RECIPIENT` — en modo prueba todo sale a la casilla de pruebas; para envío real hay que poner `false` a mano
- `OUTREACH_FROM_NAME` (default "Alexis Moyano"), `OUTREACH_DAILY_LIMIT` (default 40, tope de la rampa), `OUTREACH_PUBLIC_URL` (base de los enlaces de baja)
- `OUTREACH_CRON_SECRET` — cron de correos (`/api/outreach/cron`). Propio, sin fallback

---

## Comandos

```bash
npm run dev          # Dev server con Turbopack
npm run build        # Build de producción
npm run typecheck    # tsc --noEmit
npm run test         # Vitest (todos los tests)
npx vitest run src/lib/leads   # Solo módulo de leads
npm run lint         # ESLint
npm run format       # Prettier
```

---

## Estructura de directorios

```
src/
├── app/
│   ├── (auth)/              # Login, signup, forgot-password
│   ├── (dashboard)/         # Rutas protegidas (layout con sidebar)
│   │   ├── dashboard/       # Métricas y actividad en tiempo real
│   │   ├── inbox/           # Inbox compartido de WhatsApp
│   │   ├── contacts/        # Gestión de contactos
│   │   ├── leads/           # Módulo Leads Meta
│   │   ├── leads/sources/   # Configurar fuentes (Google Sheets, wizard)
│   │   ├── pipelines/       # Kanban de ventas
│   │   ├── broadcasts/      # Campañas masivas
│   │   ├── automations/     # Builder y logs
│   │   ├── flows/           # Builder visual (canvas)
│   │   ├── notifications/   # Centro de notificaciones
│   │   └── settings/        # Config de cuenta y team
│   └── api/
│       ├── account/         # Perfil, miembros, invitaciones, API keys
│       ├── automations/     # CRUD + engine + cron
│       ├── flows/           # CRUD + ejecución + cron
│       ├── leads/           # sync, sources (+preview), contacted, import-historico
│       ├── v1/              # REST API pública (broadcasts, contacts, conversations, webhooks)
│       └── whatsapp/        # Config, webhook, media, templates, broadcasts
├── components/
│   ├── ui/                  # Componentes base (button, dialog, tabs, input, etc.)
│   ├── layout/              # Header, sidebar (con nav a /leads), theme toggle
│   ├── inbox/               # Thread de mensajes, composer, reacciones
│   ├── automations/         # Builder visual de automaciones
│   ├── flows/               # Canvas, editor de nodos, validación
│   ├── broadcasts/          # Wizard 4 pasos
│   ├── contacts/            # Form, import CSV, campos personalizados
│   ├── pipelines/           # Kanban, deal cards, analytics
│   ├── dashboard/           # Charts, feed de actividad, métricas
│   ├── settings/            # Todos los paneles de configuración
│   ├── presence/            # Presencia en tiempo real
│   └── tremor/              # Wrappers Recharts (bar, colores, Y-axis)
├── hooks/                   # use-auth, use-realtime, use-presence, use-can, etc.
├── lib/
│   ├── auth/                # requireRole(), account context, roles, invitaciones
│   ├── automations/         # Engine de automaciones, templates, triggers
│   ├── contacts/            # findExistingContact() (dedupe por teléfono)
│   ├── flows/               # Engine de flows, layout, templates, validación
│   ├── leads/               # Módulo completo (ver sección dedicada abajo)
│   ├── supabase/            # createBrowserClient / createServerClient
│   ├── webhooks/            # Delivery, firma, SSRF checks
│   └── whatsapp/            # Meta Cloud API, encriptación AES-256-GCM, templates
├── types/
│   └── index.ts             # Todas las interfaces (Profile, Contact, Message, Deal, etc.)
└── middleware.ts             # Auth + redirección de rutas
supabase/
└── migrations/              # 30 migraciones SQL (aditivas)
docs/
├── public-api.md            # Referencia REST /api/v1
└── leads-meta/README.md     # Guía del módulo de leads
```

---

## Multi-tenancy

- Tabla `accounts` + `profiles.account_id` + `account_role_enum` (owner/admin/agent/viewer)
- Función `is_account_member(account_id)` — SECURITY DEFINER — usada en todas las políticas RLS
- **Todas** las tablas de dominio tienen RLS habilitado
- El `supabaseAdmin()` (service role) bypasea RLS; usarlo **solo en rutas server-side**
- `requireRole('admin')` en `src/lib/auth/account.ts` — helper para rutas de API que necesitan un rol mínimo

---

## Módulo Leads Meta (`src/lib/leads/`)

Ingesta leads de Meta Lead Ads (vía Google Sheets intermedias) hacia el CRM nativo.

### Archivos

| Archivo | Rol |
|---------|-----|
| `types.ts` | Interfaces + puerto `LeadRepository` |
| `phone.ts` | `normalizeArgentinePhone()` — E.164, trunk 0, prefijo `p:` |
| `mapping.ts` | `detectColumnByContent()` + `suggestMapping()` (wizard) — detecta columnas por contenido, no por header |
| `sheet-url.ts` | `parseSheetUrl()` — extrae spreadsheetId y gid de una URL |
| `google-sheets.ts` | Auth JWT RS256 (sin googleapis), lectura REST Sheets v4, pestañas |
| `meta-api.ts` | Fuente directa Meta Graph API: forms/leads por página + `mapApiLead()` (id con prefijo `l:` para dedupe entre canales; sin estados — el CRM manda) |
| `ingest.ts` | Orquestación claim-first + sync de estados planilla→CRM |
| `repository.ts` | Adaptador Supabase del puerto `LeadRepository` |
| `capi.ts` | Meta Conversions API: SHA-256 allowlist, reconciliación idempotente |
| `leads.test.ts` | 29 tests Vitest: phone, mapping (trampa Hoja 2), ingest claim-first, sync de estados, wizard |

### Patrones clave

**Claim-first (anti-duplicados):**
```sql
INSERT INTO leads (account_id, meta_lead_id, ...)
ON CONFLICT (account_id, meta_lead_id) DO NOTHING
```
Si el proceso crashea con `status='claimed'`, el próximo ciclo reanuda desde el checkpoint sin crear entidades duplicadas.

**Detección de columnas por contenido (Hoja 2):**
La columna `id` de la hoja puede estar con header corrupto (`¡`) o haber una columna `id` vacía como decoy. `detectColumnByContent()` escanea celdas reales con regex `^l:\d+$` — ≥80% de matches en una columna gana. Ídem para teléfonos con prefijo `p:`.

**Wizard de fuentes (`leads/sources`):**
Alta en 3 pasos: URL→pestaña (una fuente = una pestaña), mapeo de columnas con
nombre elegido para cada custom field (`column_mapping.custom`), y mapeo
`lead_status`→etapa (`column_mapping.statusToStage`). Preview vía
`POST /api/leads/sources/preview`.

**Sync de estados planilla→CRM (`ingest.ts` / migración 030):**
El comprador trabaja `lead_status` en la hoja DESPUÉS de la ingesta. En cada
pasada del cron, si el estado cambió, el deal se mueve a la etapa mapeada —
salvo que un humano lo haya movido en el Kanban (`deals.stage_id !=
leads.synced_stage_id`): en ese caso la planilla pierde el control de ese deal
para siempre (`synced_stage_id = NULL`). Así la transición planilla→CRM es
automática por deal.

**Sin `last_synced_at`:** Lectura completa del rango en cada ciclo. La idempotencia la da el claim sobre `meta_lead_id`.

**Reparto 1-a-1 (`rotation.ts`):** recibe quien hace MÁS TIEMPO que no recibe
— no quien menos acumuló. Vale igual para el pozo común (`pickLeastLoaded`) y
para las tandas (`pickByQuota`), así el reparto no cambia de comportamiento
según haya tandas cargadas o no.

Antes ganaba el de menor cantidad: con una tanda en 0/50 y otra en 35/50, la
primera se llevaba los 35 leads siguientes seguidos y la segunda quedaba seca
hasta emparejarse. El turno lo marca ahora `lead_packages.last_delivered_at`
(estampado al sellar) y, para el pozo común, la última asignación en
`activity_log` dentro del ciclo. `delivered` sólo decide si la tanda llegó a su
cupo. Una pausa no genera deuda: al volver se toma un turno y queda al día.

**Reclamo de leads sin trabajar (`reclaim.ts`):** un lead que nadie trabajó
queda **SIN ASIGNAR** y se le avisa a los admin (notificación in-app por lead +
un push agrupado por corrida). NO se reasigna solo a otro asesor: eso movía el
problema de escritorio sin hacerlo visible. "Trabajado" = nota, click-to-chat o
**etiqueta** posterior a la asignación actual — el corte es por asignación para
que un lead reasignado no arrastre el trabajo del asesor anterior. La ventana
es `STALE_DAYS` (3 días) desde `assigned_at`; `RECLAIM_AFTER_ISO` excluye el
backlog histórico.

**CAPI compliance:** Solo se hashean email, phone, nombre con SHA-256. Las respuestas del formulario y datos de salud NUNCA salen del sistema. `raw_payload` restringido por RLS a owner/admin. La conversión se dispara cuando el deal llega a la etapa `trigger_stage_name` (la sync de estados hace que `closed-won` de la hoja llegue ahí).

### Flujo de uso

1. Aplicar migraciones `029_leads_meta.sql` y `030_lead_source_wizard.sql` (`supabase db push`)
2. Crear service account en Google Cloud, compartir hojas con el email del SA
3. Poner `GOOGLE_SERVICE_ACCOUNT_JSON` en `.env.local`
4. UI: Leads → Fuentes → pegar la URL → wizard (pestaña → columnas con nombre propio → estados→etapa)
5. Cron: `GET /api/leads/sync` con header `x-cron-secret: <LEADS_CRON_SECRET>` cada 2-5 min
6. Opcional: `POST /api/leads/import-historico` para importar histórico

### Rutas API del módulo

| Ruta | Método | Rol | Función |
|------|--------|-----|---------|
| `/api/leads/sync` | GET | cron-secret | Ingesta + sync de estados + CAPI |
| `/api/leads/sources` | POST | admin | Alta de fuente (con columnMapping) |
| `/api/leads/sources/preview` | POST | admin | Preview del wizard (pestañas + sugerencias) |
| `/api/leads/contacted` | POST | agent | Traza click-to-chat |
| `/api/leads/import-historico` | POST | admin | Import histórico |
| `/api/leads/stage` | POST | agent | Cambio de etapa (durable, con traza) |
| `/api/admin/accounting/packages/[id]` | DELETE | admin | Eliminar tanda (borra pagos, desvincula leads) |
| `/api/leads/bulk` | POST | agent | Etapa o etiquetas en masa (por ids o por filtro) |
| `/api/leads/tags` | POST | agent | Asignar/quitar etiqueta (durable, idempotente, con traza) |

---

## Prospección de empresas (`src/lib/prospecting/`, migración 057)

Módulo `/empresas` para buscar PyMEs y ofrecer planes corporativos. Spec:
`docs/superpowers/specs/2026-12-16-prospeccion-empresas-design.md`; plan de la fase 1:
`docs/superpowers/plans/2026-12-16-prospeccion-fase1.md`. Separado de contactos/deals:
una empresa recién pasa a contacto + deal (embudo "Corporativo", creado solo por
`ensureCorporatePipeline`) al tocar "Convertir en oportunidad".

- **treg** (`treg.ts`): `POST https://treg.to/call/<endpoint>` con `X-Treg-Token`,
  `X-Treg-Org` y `X-Treg-Route-Max-Cost`; el costo real viene en `X-Treg-Cost-Micro`.
  treg elige proveedor por llamada y **la forma de la respuesta de Maps cambia según el
  proveedor**: `maps.ts` mapea dataforseo (fixture real en `__fixtures__/`) y nombres genéricos.
- **Enriquecimiento** (`enrich.ts`, cron `GET /api/prospecting/enrich` cada 5 min con
  `x-cron-secret`): `companies.enrich` con `{domain, name}` (con el nombre aparecen los
  empleados) → si no hay correo, anymailfinder genéricos → verificación (máx. 3).
- **Tope de gasto** (`budget.ts`): suma `prospect_treg_calls` del día AR; búsqueda y cron
  comparten el tope `PROSPECTING_DAILY_CAP_USD`.
- **Filtro único** (`company-filter.ts`): lo usan la página y el export CSV;
  `scopeCompanyFilterToRole` acota al agent a lo suyo (la RLS 057 es el muro).
- **Acceso**: módulo `empresas` en `MODULES`; un agent lo ve solo si se lo habilitan en
  Miembros. `requireProspecting()` (`access.ts`) lo exige en las rutas API para que nadie
  dispare búsquedas pagas sin el módulo.
- Escrituras de la ficha por endpoints durables (`/api/prospecting/companies/*`) con traza
  en `activity_log.company_id`.
- Enlaces de terceros (web, LinkedIn) pasan por `safeHttpUrl` al guardar y al mostrar, y la
  base los exige `^https?://`.
- **Privilegios por columna (057):** `authenticated` solo puede hacer UPDATE de `stage`,
  `next_followup_at`, `whatsapp_public`, `employees_*` y `assigned_agent_id`. El resto lo
  escriben búsqueda, cron y conversión con service role. Al exponer una columna nueva a la
  ficha hay que sumarle el GRANT en una migración.
- **Cron sin doble gasto:** reclama empresas pasándolas a `running` (UPDATE atómico); las
  que quedan colgadas más de 15 min vuelven a `pending`. Sin saldo en treg, la empresa
  vuelve a la cola sin gastar intento.

### Fase 2: correos automáticos (`src/lib/outreach/`, migración 058)

- **Casilla por env**, no en la base (piloto de una casilla). SMTP/IMAP de Gmail con contraseña de aplicación (`transport.ts`).
- **Cron único** `GET /api/outreach/cron` cada 5 min (`x-cron-secret: OUTREACH_CRON_SECRET`): primero lee respuestas
  (`inbox-cycle.ts`) y después envía **un** correo como mucho (`send-cycle.ts`).
- **Envío** (`send-cycle.ts`): lun–vie 9–18 AR (en modo prueba, a cualquier hora), rampa 10/día +2 por día desde el primer
  envío real hasta `OUTREACH_DAILY_LIMIT`, espaciado aleatorio 4–11 min, reclamo atómico `active→sending` (colgadas
  >15 min vuelven). Texto plano, recordatorios en el mismo hilo (In-Reply-To), `List-Unsubscribe` + one-click.
  Gmail rechaza la clave → la casilla se **pausa** (`outreach_mailbox_state.paused_reason`) hasta "Reanudar".
- **Respuestas** (`inbound.ts` clasifica: reply / unsubscribe / auto_reply / bounce): empareja por In-Reply-To/References
  con `outreach_messages.message_id` (respaldo: remitente, solo envíos reales). Respuesta → inscripción `replied`,
  `convertCompany` al embudo Corporativo, notificación `company_replied` + push. "baja" en la respuesta o el enlace
  firmado `/baja/<token>` (HMAC con clave derivada de `ENCRYPTION_KEY`) → `email_suppressions`, bloqueo permanente.
  Un GET nunca da de baja (los antivirus abren enlaces).
- **Inscripción** (`/api/outreach/enroll`): masiva por el filtro de `/empresas` (solo correo verificado, tope 300) o
  individual desde la ficha (correo elegido). No reinscribe una empresa a la que ya se le escribió.
- **Secuencias** (064): `/empresas/secuencias` y editor en `/empresas/secuencias/[id]`. Pasos `email`, `task` (aviso al
  asesor) y `set_stage`, con espera y condición opcional (si no se cumple, se saltea y sigue). El modelo y la validación
  están en `sequence-model.ts` y los usan editor, ruta y cron. Se guarda con la RPC `save_email_sequence` (transacción,
  solo service role). "Enviarme una prueba" va siempre a `OUTREACH_TEST_RECIPIENT`.
- **Orden del cron**: respuestas → inscripción automática (`auto-enroll.ts`) → tareas (`action-cycle.ts`) → un correo
  (`send-cycle.ts`). `emails_sent` cuenta correos; `next_step` cuenta pasos: no son lo mismo.
- **Inicio automático** (`trigger_type='auto'`): suma empresas en etapa Nuevo, con correo verificado y sin secuencia
  previa, hasta `daily_enroll_cap` por día AR. **En modo prueba no corre**: gastaría la lista real sin escribirle a nadie.
- **Diseño del correo** (063, `/empresas/correo`): `outreach_email_settings.config`, leído con `parseEmailStyle`. La vista
  previa usa el mismo `renderEmail` que el envío. El texto plano viaja siempre. Quién escribe figura siempre (firma o
  pie) y el enlace de baja nunca baja de 11 px. Con firma configurada, `stripWrittenSignature` saca la escrita a mano.
- **Ficha** (`company-detail-dialog.tsx`): modal centrado, pantalla completa en celular. `?empresa=<id>` la abre.
- Sin pixel de apertura a propósito: perjudica la entrega y es poco confiable (Apple/Gmail precargan imágenes).

---

## Medición de la landing (`src/lib/landing/`, migración 060)

Configuración → **Sitio web y medición** (solo admin): IDs del píxel de Meta, Google
Analytics, Google Ads y Tag Manager, y qué eventos registrar. La landing
(`prevencionLP/tracking.ts`) los lee de `GET /api/external/landing/config` al cargar:
cambiar un ID no requiere tocar código ni volver a publicar la web.

- **Solo IDs públicos en la base** (`landing_config.config`). Los tokens siguen en env.
- **La medición nunca depende del CRM:** el endpoint público no falla (ante error o tabla
  inexistente devuelve `DEFAULT_LANDING_CONFIG`), y la landing cae a la última
  configuración guardada en `localStorage` y después a la de fábrica.
- **Egress:** el endpoint guarda la configuración 60 s en memoria (`store.ts`) y se
  invalida al guardar; la landing además arranca con su copia local y renueva por detrás.
- **Cuenta:** la landing lee la de la fuente `LANDING_LEAD_SOURCE_ID`. El panel avisa si
  el admin está en otra cuenta (`servesLanding`).
- **Los IDs se validan dos veces** con el mismo formato (CRM al guardar, landing al leer):
  terminan dentro de la URL de un script.
- **Comprobar** (`POST /api/account/landing-config/check`, `checks.ts`): la web responde,
  el píxel existe (Graph API con el token de CAPI) y el contenedor de GTM existe. Para
  Analytics y Ads **no se afirma existencia**: Google sirve `gtag/js` con 200 para
  cualquier ID con formato válido (estado `info`).
- **Prueba en vivo:** el panel abre la landing con `?lp_test=<token>` (HMAC de
  `ENCRYPTION_KEY`, 15 min, `test-token.ts`). La landing saca el token de la URL antes de
  cargar nada, mide qué cargó y lo informa a `POST /api/external/landing/test-report`
  (`landing_config.last_test`). Detecta bloqueadores y IDs que no quedaron activos.
- **Conversions API de la landing** (`src/lib/leads/web-capi.ts`, migración 061): al
  ingresar un pedido, `POST /api/external/leads` guarda las señales de la visita en
  `lead_web_signals` (cookies `_fbp`/`_fbc`, IP, navegador, página sin query; RLS sin
  policies → solo service role) y manda `Lead` al píxel configurado en el panel, con
  `event_id` = `requestId` (Meta lo une con el del navegador) y `action_source: website`.
  Los cambios de etapa de un lead `web:` los manda el cron (`capi.ts`) **al píxel de la
  landing y nunca al conjunto de datos de los formularios**, como evento del CRM
  (`event_source: crm`) con las cookies guardadas. Sin `META_LANDING_CAPI_ACCESS_TOKEN` o
  sin configuración guardada, los leads web esperan sin enviarse ni reservarse. Si el
  aviso falla, el pedido igual queda guardado (no hay reintento del `Lead`: el navegador
  ya lo mandó por el píxel).
- **Eventos:** `Lead` (con `eventID` = `requestId`, listo para deduplicar con CAPI),
  `Contact` (un oyente para todo enlace `wa.me`) y `FormStep1`. Las respuestas del
  formulario nunca se envían; la coincidencia avanzada manda solo correo y celular.

---

## Escrituras durables desde el celular (`src/lib/durable-write.ts`)

**Regla: toda escritura que un asesor hace desde el celular va por endpoint +
outbox, nunca por update directo con supabase-js desde el navegador.**

El asesor cambia algo y acto seguido toca WhatsApp: `wa.me` abre la app, la
pestaña pasa a segundo plano y el SO la suspende. Un fetch normal se aborta
antes de llegar a la base y el cambio se pierde **en silencio**. Este bug
apareció tres veces (etapas en lista, en Kanban/detalle, y etiquetas).

Las tres piezas, y las tres hacen falta:

| Pieza | Qué cubre |
|-------|-----------|
| Endpoint que confirma filas afectadas | Distinguir "guardado" de "rechazado por RLS" (0 filas era invisible) |
| `fetch(..., { keepalive: true })` | Que la pestaña se descargue a mitad del request |
| Outbox en localStorage (`durable-write.ts`) | Quedarse sin señal: reintenta al volver la conexión o al volver a la app |

`durablePost()` (`src/lib/durable-write-client.ts`) devuelve **tres** estados y
quien llama los necesita distintos: `ok` (está en la base), `queued` (no llegó,
se reintenta solo → **dejar** el cambio optimista en pantalla), y rechazado
(→ **revertir**). Un 4xx que no sea 408/429 no se reintenta: sin permiso no
mejora insistiendo. Los pedidos se colapsan por `id` (`stage:<dealId>`,
`tag:<contactId>:<tagId>`) para que la cola no reaplique una etapa vieja encima
de la nueva. Los endpoints deben ser **idempotentes** porque la cola reenvía.

Todo cambio queda en `activity_log` (`stage_change`, `tag_added`,
`tag_removed`): sin esa traza, estos bugs sólo se detectan por reporte verbal.

---

## Declaraciones de salud (`src/lib/health-declarations/`, migración 055)

Botón "Declaración de salud" en el detalle del lead → `POST /api/health-declarations`
crea un enlace único `/ds/<token>` (en la base solo el SHA-256 del token) y el
asesor lo manda por WhatsApp. El prospecto completa un formulario mobile (titular
+ grupo familiar; las preguntas de mujer aparecen al elegir "Mujer"), toca
Guardar → `POST /api/health-declarations/<token>` (público, service role) valida
con `parseDeclaration()`, arma el texto con `formatDeclaration()` **en el
servidor**, lo guarda como nota del contacto (a nombre del asesor) y el
navegador salta al WhatsApp del asesor con el texto listo (y copiado).

- El destino es `profiles.whatsapp_phone` del asesor que creó el enlace
  (Ajustes → Tu perfil), copiado en `health_declarations.advisor_phone`.
  Sin ese número no se puede crear el enlace (409 `missing_whatsapp`).
- Una sola respuesta por enlace (UPDATE filtra `status='pending'`); vence a los 30 días.
- Historial: pestaña "Declaraciones" del detalle del lead, lee de la tabla (no de
  las notas, que se pueden borrar). La tabla no tiene policies de UPDATE/DELETE.
- El enlace muestra la declaración respondida solo `SUMMARY_VISIBLE_DAYS` (7) días
  después de responder; luego solo "ya la enviaste".
- `/ds` NO va en `PUBLIC_ROUTES`: cada página tiene datos de una persona.
- Datos de salud: nunca salen hacia Meta/CAPI.

---

## Cache-Control: privado por defecto (`next.config.ts`)

**Toda página que no esté en `PUBLIC_ROUTES` sale con `private, no-store`.**

Antes la regla catch-all mandaba `public, max-age=0, s-maxage=300,
stale-while-revalidate=86400` a *todo* lo que no fuera `/api` ni `/_next`, y
eso pisaba lo que Next.js ponía en las rutas autenticadas. Dos efectos reales:

1. **`router.refresh()` devolvía datos viejos.** El payload RSC es un GET a la
   misma URL, así que `stale-while-revalidate` dejaba al navegador contestarlo
   al instante desde su caché y revalidar por detrás. Guardabas un cambio, el
   panel seguía mostrando lo anterior, y sólo recargando a mano aparecía. Se
   notó primero en Contabilidad, pero afectaba a cualquier pantalla que
   dependiera de `router.refresh()`.
2. **`public` sin `Vary: Cookie`** habilitaba a cualquier caché compartida a
   guardar el HTML autenticado de un usuario y servírselo a otro. Nada delante
   de la app lo cacheaba, que es la única razón por la que no se filtró.

Al agregar una página **pública** nueva, sumala a `PUBLIC_ROUTES`. Olvidarse
sólo cuesta latencia (no se cachea en el borde), nunca corrección — el default
es el seguro. Verificar con `curl -I` sobre el build de producción (`npm run
build && npm start`): en `npm run dev` Next impone sus propios headers y no se
ve el efecto.

---

## Bandeja de leads: un solo filtro, dos consumidores

`src/lib/leads/lead-filter.ts` define el filtro de `/leads` (etapa, etiqueta,
asesor, duplicados, fecha de ingreso) y lo usan **la página** (para listar) y
**`/api/leads/bulk`** (para saber sobre qué filas opera "seleccionar todos").
Si cada uno interpretara los query params por su cuenta, "seleccioné 1057" y
"se modificaron 1057" podrían no ser el mismo conjunto.

`scopeFilterToRole()` es la **segunda puerta** del control de acceso: a un
`agent` le fuerza `assignedTo = su user_id` y le saca "solo duplicados", sin
importar qué diga la URL o el body. La RLS (037) sigue siendo el muro real,
pero el servidor no ejecuta la consulta que le pidan — un asesor que manipule
el request termina operando sobre lo suyo, explícitamente y con test propio.
La función es idempotente: reaplicarla nunca ensancha el alcance.

Al agregar un filtro nuevo hay que tocar **un** archivo: `parseLeadFilter`
(leerlo), `applyLeadFilter` (traducirlo a la query) y, si es sensible,
`scopeFilterToRole` (acotarlo). La UI lo manda solo; el bulk lo hereda.

Acciones masivas: `/api/leads/bulk` es idempotente (upsert con
`ignoreDuplicates` para etiquetas), tiene tope de `MAX_IDS` por request y
responde `affected` — **cuántas filas cambiaron de verdad**, no cuántas se
pidieron. La UI muestra ese número, así que si la RLS dejó leads afuera se ve.

### Mobile

Debajo de `sm` la bandeja NO usa tabla: es una lista de tarjetas a ancho
completo (`-mx-4`, sin contenedor con borde). La tabla comprimida a 390px
dentro de un `overflow-x-auto` obligaba a deslizar para llegar a las acciones.
Los filtros van detrás de un botón "Filtros" con contador; apilados empujaban
la lista fuera de la pantalla. Áreas táctiles de 44px (`min-h-11`) en todo
control que se toque con el pulgar.

---

## Migraciones

30 migraciones SQL en `supabase/migrations/`, todas aditivas (no modifican datos existentes):

```
001 — Schema inicial (profiles, contacts, conversations, messages, deals, pipelines)
002 — Mejoras de pipelines
003 — broadcast_recipient.whatsapp_message_id
004 — Cascade delete contactos
005 — Contadores incrementales broadcasts
006 — Tablas de automaciones
007 — Contador de automaciones
008 — Storage para avatares
009 — Acciones/reacciones en mensajes
010 — Builder de flows
011 — Beta features en perfil
012 — Contador de flows
013 — Unique en whatsapp_config phone_number_id
014 — Integración templates Meta
015 — Registro WhatsApp
016 — Media en flows
017 — Cuentas compartidas (multi-user, roles)
018 — RPCs de gestión de miembros
019 — RPCs de invitaciones
020 — Followups de account sharing
021 — Moneda default de cuenta
022 — Dedup de teléfonos en contactos (phone_normalized, índice UNIQUE)
023 — Media en inbox
024 — Presencia en tiempo real
025 — Filtrar contactos por tags
026 — API keys
027 — Notificaciones in-app
028 — Webhook endpoints
029 — Módulo Leads Meta (lead_sources, leads, lead_capi_events, lead_intake_errors, lead_capi_config, lead_sync_runs)
030 — Wizard de fuentes (sheet_status/synced_stage_id en leads, índice único de fuentes activas, contador stage_synced)
031 — Fuente directa Meta Graph API (kind meta_api, meta_page_id, meta_form_ids)
054 — Reparto 1-a-1 (lead_packages.last_delivered_at) + notificación de lead liberado
055 — Declaraciones de salud por enlace (health_declarations, profiles.whatsapp_phone)
056 — Categoría en mensajes rápidos (quick_messages.category; la app agrupa por ella)
057 — Prospección de empresas (companies, company_emails, company_notes, prospect_searches, prospect_treg_calls, activity_log.company_id)
058 — Correos de prospección (email_sequences, sequence_steps, outreach_enrollments, outreach_messages, email_suppressions, outreach_mailbox_state, notifications.company_id)
059 — Estado de secuencia en companies (outreach_status/sequence_id/sent/next_at, mantenido por trigger sobre outreach_enrollments)
060 — Medición de la landing (landing_config: IDs de píxel/Analytics/Ads/GTM + última prueba en vivo)
061 — Señales de la visita de leads web (lead_web_signals: _fbp/_fbc, IP, navegador, página) para Conversions API
062 — Guardia de privilegios: el navegador no cambia rol/cuenta/permisos en profiles ni el dueño en accounts (triggers); funciones internas DEFINER sin acceso anon
063 — Diseño de los correos de prospección (outreach_email_settings, outreach_messages.format)
064 — Secuencias personalizadas (pasos tarea/etapa, condiciones, inicio automático, save_email_sequence, notificación company_task)
```

---

## Patrones y convenciones

### Supabase clients

```typescript
// En Server Components / API routes:
import { createServerClient } from "@/lib/supabase/server";
const supabase = await createServerClient();

// Admin (bypasea RLS) — solo server-side:
import { supabaseAdmin } from "@/lib/automations/admin-client";
const admin = supabaseAdmin();

// En Client Components:
import { createBrowserClient } from "@/lib/supabase/client";
```

### Auth en rutas API

```typescript
import { requireRole, toErrorResponse } from "@/lib/auth/account";

export async function POST(req: Request) {
  try {
    const ctx = await requireRole("admin"); // lanza si no tiene el rol
    // ctx.accountId, ctx.userId, ctx.supabase
  } catch (err) {
    return toErrorResponse(err);
  }
}
```

### Deduplicación de contactos

`findExistingContact()` en `src/lib/contacts/dedupe.ts` — busca por `phone_normalized` (columna generada: solo dígitos). Usada por el módulo de leads y por la ingesta de contactos CSV.

### Encriptación WhatsApp

Los tokens de WhatsApp se encriptan con AES-256-GCM usando `ENCRYPTION_KEY` antes de guardarse en DB. Ver `src/lib/whatsapp/`.

### Cron pattern

Todas las rutas cron usan:
```typescript
export const runtime = "nodejs";
// GET protegido por x-cron-secret header
```
El secret cae a `AUTOMATION_CRON_SECRET` si no hay uno específico.

### Port/Adapter (módulo leads)

`LeadRepository` en `types.ts` define la interfaz. `ingest.ts` depende solo del puerto. `repository.ts` es el adaptador Supabase. `FakeRepo` en tests es la implementación in-memory.

---

## Seguridad

- RLS en todas las tablas — siempre verificar que nuevas tablas tengan políticas
- `profiles`: la RLS deja a cada uno editar su fila, pero el trigger `enforce_profile_privilege_columns` (062) rechaza desde el navegador cualquier cambio de rol, cuenta, módulos, bloqueo, tope o recepción de leads. **Una columna de control nueva en `profiles` hay que sumarla a ese trigger**; esos datos se cambian solo por RPC `SECURITY DEFINER` o service role
- `SUPABASE_SERVICE_ROLE_KEY` — solo en server, nunca en cliente
- `META_CAPI_ACCESS_TOKEN` — solo en env, nunca en DB
- `raw_payload` de leads — RLS restringido a owner/admin
- Tokens WhatsApp — AES-256-GCM
- Webhook signatures — HMAC-SHA256 verificado con `META_APP_SECRET`
- SSRF checks en entregas de webhooks salientes
- CSP — actualmente `Report-Only` (sin bloqueo); hardening pendiente

---

## Tests

```bash
npm run test                           # Todos
npx vitest run src/lib/leads           # Solo leads
npx vitest run src/middleware          # Solo middleware
```

Tests en `*.test.ts` al lado de los archivos que testean. Usan Vitest. No hay setup de base de datos real — los tests de leads usan `FakeRepo` in-memory.

> Nota (entorno local Windows/ART): `src/lib/currency.test.ts` y
> `src/lib/dashboard/date-utils.test.ts` tienen fallas dependientes de
> timezone/ICU en máquinas UTC-3; en CI (UTC) pasan. No están relacionadas
> con el código de la app.

---

## Deployment

Producción actual: **Dokploy** (build por Dockerfile multi-stage, Next standalone) en `appcrm.prevencion-salud.com`.
- Build args (se hornean en el bundle): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- Env de runtime: `SUPABASE_SERVICE_ROLE_KEY`, `ENCRYPTION_KEY`, `META_APP_SECRET`, y las del módulo de leads
- El dominio en Dokploy va SIN `https://` en el campo Host; Container Port 3000

También funciona: Hostinger Managed Node.js, Vercel, Railway, VPS propio con `npm run build && npm start`.
