# Plan de implementación — Prospección de empresas, fase 1 (módulo Empresas)

Spec: `docs/superpowers/specs/2026-12-16-prospeccion-empresas-design.md`
Fecha: 2026-12-16 · Alcance: solo fase 1 (sin envío de correos; eso es fase 2).

**Resultado de la fase:** Ale (o un admin) busca "rubro + zona", las empresas entran sin
repetidos a `/empresas`, un cron las enriquece (datos, correos, verificación) con tope de
gasto diario, y se trabajan a mano: llamar, abrir un borrador de correo, WhatsApp si es
público, notas, etapas, seguimiento. Cuando una muestra interés, "Convertir en
oportunidad" crea contacto + deal en el embudo **Corporativo**.

## Lo que ya se verificó con la cuenta real de treg (2026-12-16, gasto total ≈ US$ 0,004)

| Llamada | Resultado | Costo |
|---|---|---|
| `treg.google.serp.maps` `{q, country:"ar", language:"es"}` | 200, servido por `dataforseo`. Cada fila trae `place_id`, `title`, `category`, `address`, `address_info{city,region,zip}`, `phone` (formato raro: `+54351422-2633`), `url`, `domain`, `rating{value,votes_count}`, `is_claimed`, `latitude/longitude`, `work_hours` | US$ 0,0014 |
| `treg.companies.enrich` `{domain}` (2 dominios cordobeses) | 200. Nombre, web, teléfono, ubicación y redes sí; **`employees: null` en los dos**, `linkedin_url: null` | US$ 0,0007 y 0,0019 |

Consecuencias para el plan:

1. **El formato de Maps depende del proveedor que treg elija.** El mapeo tiene que aceptar
   la forma de dataforseo (la vista) y caer a nombres genéricos (`name`, `website`,
   `rating` numérico, `reviews`) si responde otro. Guardamos la respuesta real como
   fixture de test.
2. **La cantidad de empleados casi no va a venir para PyMEs argentinas.** La prioridad no
   puede depender de ese dato: se ordena por señales indirectas (reseñas, web propia,
   ficha reclamada, rubro, correo verificado) y `employees_est` se usa solo si aparece o
   si la vendedora lo carga a mano. Mandar `name` además de `domain` habilita más
   proveedores en treg; se prueba en la tarea 4.
3. Auth confirmada: `X-Treg-Token` + `X-Treg-Org`. El costo real viene en el header
   `X-Treg-Cost-Micro` y el id en `X-Treg-Call-Id`.

## Prerrequisitos

- [x] Token de treg en `.env.local` (`TREG_TOKEN`, `TREG_ORG`).
- [ ] `TREG_TOKEN` y `TREG_ORG` en el entorno de Dokploy (lo hace el usuario).
- [ ] Cerrar antes lo pendiente: migración 056 aplicada y commit de mensajes rápidos
      (cada paso con OK del usuario), para no apilar 056 + 057 sin aplicar.
- [ ] Programar el cron nuevo en el mismo lugar donde está el de `/api/leads/sync`.

## Decisiones de esta fase

- **Correo en fase 1 = `mailto:`** con asunto y cuerpo prearmados, que abre el cliente de
  la vendedora. Nada se envía desde la app hasta la fase 2.
- **Correos de la empresa:** primero los que devuelva `companies.enrich` (gratis dentro de
  esa llamada); si no hay y la empresa tiene dominio, `anymailfinder.companies.emails.list`
  con `email_type: "generic"` (US$ 0,02, solo cobra si encuentra; es síncrono, a
  diferencia de icypeas que exige polling). Después `treg.people.email.verify` por correo.
- **`whatsapp_public`:** Maps no lo informa. Queda como casilla en la ficha que marca la
  vendedora; el botón de WhatsApp solo aparece con esa casilla o con la etapa "respondió".
- **Embudo Corporativo:** se crea desde el código la primera vez que se convierte una
  empresa (`ensureCorporatePipeline`), no en la migración, porque `pipelines.user_id`
  es obligatorio y depende de quién lo dispara.
- **Visibilidad:** módulo nuevo `empresas` en `MODULES`. Admin/owner lo ven; a un agent
  hay que habilitárselo en Miembros (no entra en `DEFAULT_ASESOR_MODULES`).
- **Tope de gasto:** `PROSPECTING_DAILY_CAP_USD` (env, default 2). Se suma desde la tabla
  `prospect_treg_calls` del día (hora AR). Búsqueda y enriquecimiento comparten el tope.

## Tareas

Cada tarea: test primero (Vitest), implementación mínima, `npm run typecheck` y
`npx vitest run src/lib/prospecting` en verde antes de pasar a la siguiente.

### 1. Migración 057 — tablas (sin aplicar)

Archivo: `supabase/migrations/057_prospecting_companies.sql`. Aditiva e idempotente.

- `prospect_searches` (id, account_id, created_by, query, rubro, zona, found, inserted,
  duplicates, cost_micro, created_at).
- `companies` (id, account_id, search_id, place_id, name, category, address, city,
  province, phone_e164, phone_digits, phone_valid, website, domain, rating, reviews,
  is_claimed, whatsapp_public bool default false, employees_est int, employees_source,
  linkedin_url, priority int, stage text default 'nuevo' con CHECK
  (nuevo|contactado|respondio|reunion|cliente|descartado), assigned_agent_id,
  next_followup_at, enrich_status (pending|done|failed) default 'pending',
  enrich_attempts int default 0, enriched_at, deal_id, contact_id, created_at, updated_at).
  - `UNIQUE (account_id, place_id)`; índice parcial único `(account_id, phone_digits)`
    donde no es null; índices `(account_id, stage, priority DESC)`,
    `(account_id, enrich_status)` parcial `pending`, `(account_id, next_followup_at)`.
- `company_emails` (id, company_id, account_id, email, kind role|person, person_name,
  person_title, verify_status unknown|valid|invalid|risky, source, created_at;
  `UNIQUE (company_id, lower(email))`).
- `company_notes` (id, company_id, account_id, user_id, body, created_at).
- `prospect_treg_calls` (id, account_id, endpoint, company_id null, search_id null,
  cost_micro int, call_id, ok bool, created_at). Base del tope y de la auditoría de costo.
- `activity_log`: agregar `company_id UUID REFERENCES companies(id) ON DELETE SET NULL`
  + índice. Acciones nuevas: `company_stage_change`, `company_note`, `company_call`,
  `company_email_draft`, `company_whatsapp`, `company_converted`, `company_assigned`.
- **RLS**, mismo criterio que 037: admin ve todo; agent solo `assigned_agent_id =
  auth.uid()`. Hijas (`company_emails`, `company_notes`) por EXISTS sobre `companies`.
  `prospect_searches` y `prospect_treg_calls`: SELECT admin; INSERT solo service role.
- Verificación local: revisar el SQL con el agente `database-reviewer`. **No se aplica
  en producción sin OK explícito** (regla del usuario).

### 2. Tipos y puerto treg — `src/lib/prospecting/treg.ts`

- `interface TregClient { call<T>(endpoint, body, opts?: { maxCostUsd }): Promise<TregResult<T>> }`
  con `TregResult = { ok: true, data, costMicro, callId, servedBy } | { ok: false,
  status, code, message, costMicro }`.
- Adaptador HTTP `createHttpTregClient({ token, org, fetch })`: `POST
  https://treg.to/call/<id>`, headers `X-Treg-Token`, `X-Treg-Org`,
  `X-Treg-Route-Max-Cost`, timeout 30 s con `AbortController`. Lee
  `X-Treg-Cost-Micro`/`X-Treg-Call-Id`/`X-Treg-Served-By`. Mapea 402
  `insufficient_balance` → `code: "no_balance"`, 402 `route_max_cost` → `"over_cap"`,
  400 → `"bad_params"`, 429/502/503 → `"retryable"`.
- `FakeTregClient` en `treg.test-helpers.ts` con respuestas enlatadas por endpoint.
- Tests: parseo de headers, cada código de error, timeout.

### 3. Mapeo de Maps — `src/lib/prospecting/maps.ts` (porta `aLead`)

- `mapPlace(raw): CompanyDraft | null`. Acepta la forma dataforseo (`title`,
  `rating.value`, `rating.votes_count`, `address_info.city/region`, `url`, `domain`) y
  la genérica (`name`, `website`, `rating` número, `reviews`/`user_ratings_total`).
  Sin `place_id` y sin teléfono → `null`.
- Teléfono con `normalizeArgentinePhone` (test: `+54351422-2633` → dígitos
  `543514222633`, `valid`).
- `domain` = el del proveedor o el host de `url`, sin `www.`; descartar dominios de
  redes (facebook, instagram, linktr.ee, wa.me, google) para no buscar correos ahí.
- Fixture: `src/lib/prospecting/__fixtures__/maps-dataforseo.json` con 3 filas reales
  recortadas (sin imágenes ni horarios).

### 4. Enriquecimiento — `src/lib/prospecting/enrich.ts`

- `enrichCompany(company, treg) → { patch, emails[], calls[] }`, pura salvo el cliente:
  1. `treg.companies.enrich` con `{domain, name}` si hay dominio; si no, `{name}`.
     Toma `employees` (parsear rangos tipo "11-50" a número medio y guardar el texto en
     `employees_source`), `linkedin_url`, `industry`, `emails`.
  2. Si no salió ningún correo y hay dominio: `anymailfinder.companies.emails.list`
     `{domain, email_type:"generic"}`.
  3. `treg.people.email.verify` por cada correo nuevo (máx. 3 por empresa).
- Prueba real única al implementar (con OK del usuario, < US$ 0,10): enrich con
  `{domain, name}` sobre las mismas 2 empresas para ver si aparece `employees`.
- Tests con `FakeTregClient`: sin dominio, con correos del enrich (no llama a
  anymailfinder), sin correos (sí llama), verify inválido, error `retryable` (no marca
  `failed`), 3 fallos → `failed`.

### 5. Prioridad — `src/lib/prospecting/priority.ts` (porta `prioridad`, reponderada)

- Puntaje 0–100: correo verificado +30, web propia +15, reseñas `min(20, reviews/5)`,
  ficha reclamada +5, teléfono válido +10, `employees_est` 10–49 +10 / ≥50 +20,
  rubro en lista "alto potencial" (estudios contables y jurídicos, constructoras,
  logística, industria, colegios privados, concesionarias) +10.
- Tests de tabla con casos límite.

### 6. Dedupe y repositorio — `src/lib/prospecting/repository.ts`

- `insertCompanies(admin, accountId, searchId, drafts)` con `upsert(..., { onConflict:
  "account_id,place_id", ignoreDuplicates: true })` y devuelve insertadas/repetidas;
  un repetido por teléfono también cuenta como repetido (índice parcial).
- `claimPendingCompanies(admin, limit)`, `saveEnrichment`, `recordTregCall`,
  `spentTodayMicro(admin, accountId)` (día en `America/Argentina/Cordoba`).
- `budget.ts`: `canSpend(spentMicro, capUsd, estimateMicro)` pura, con tests.

### 7. Búsqueda — `POST /api/prospecting/search`

- `requireRole("agent")` + módulo `empresas` habilitado. Body `{rubro, zona}`
  (validados, máx. 80 caracteres). Query a treg: `"<rubro> en <zona>"`, `country:"ar"`,
  `language:"es"`, tope por llamada US$ 0,02.
- Si el gasto del día ya pasó el tope → 429 con mensaje claro.
- Inserta búsqueda + empresas (service role, `account_id` del contexto, asignadas a quien
  buscó si es agent), registra la llamada en `prospect_treg_calls`.
- Responde `{found, inserted, duplicates, costUsd}`.

### 8. Cron — `GET /api/prospecting/enrich`

- Patrón de `/api/leads/sync`: `runtime = "nodejs"`, `x-cron-secret` contra
  `PROSPECTING_CRON_SECRET ?? AUTOMATION_CRON_SECRET`.
- Por cuenta: si `spentToday >= cap` corta; si no, toma hasta 10 `pending`, enriquece
  de a una, guarda, recalcula prioridad. Resumen JSON por cuenta.
- Columnas mínimas en cada select (egress de Supabase Free).

### 9. Endpoints de trabajo (durables, idempotentes, con `activity_log`)

- `POST /api/prospecting/companies/stage` `{companyId, stage}`: con `contactado`
  agenda `next_followup_at = now + 3 días`; con `cliente`/`descartado` lo anula.
  0 filas → 403.
- `POST /api/prospecting/companies/note` `{companyId, body}`.
- `POST /api/prospecting/companies/touch` `{companyId, kind: call|email_draft|whatsapp}`
  (traza, como `/api/leads/contacted`).
- `POST /api/prospecting/companies/update` `{companyId, whatsappPublic?, employeesEst?,
  followupAt?}`.
- `POST /api/prospecting/companies/assign` (admin) `{companyIds, agentId}`.
- `POST /api/prospecting/companies/convert` `{companyId}`: `ensureCorporatePipeline`
  (etapas: Nuevo contacto, Reunión, Propuesta enviada, Ganado, Perdido), crea contacto
  (dedupe con `findExistingContact` por teléfono) + deal, guarda `deal_id`/`contact_id`.
  Idempotente: si ya tiene `deal_id`, devuelve ese.
- Tests: scope por rol (un agent no puede tocar una empresa no asignada), idempotencia
  del convert.

### 10. Filtro compartido — `src/lib/prospecting/company-filter.ts`

- Igual que `lead-filter.ts`: `parseCompanyFilter` (etapa, rubro, ciudad, rango de
  empleados, `conCorreo`, `whatsappPublico`, asignada, "para seguir hoy"),
  `applyCompanyFilter`, `scopeCompanyFilterToRole` (agent → solo lo suyo). Tests.

### 11. UI `/empresas`

- `src/app/(dashboard)/empresas/page.tsx` (server): KPIs (total, con correo verificado,
  contactadas, para seguir hoy, gasto del día / tope), filtros, lista paginada en el
  servidor (25 por página, columnas mínimas). Desktop tabla; mobile tarjetas con filtros
  detrás de botón y áreas de 44 px (mismo patrón que `/leads`).
- `search-dialog.tsx`: rubro + zona, muestra el resultado y el costo.
- `company-detail.tsx` (panel lateral / hoja en mobile): datos, correos con estado de
  verificación, notas, historial, selector de etapa y fecha de seguimiento, acciones:
  Llamar (`tel:`), Correo (`mailto:` con plantilla editable guardada en localStorage),
  WhatsApp (solo con `whatsapp_public` o etapa `respondio`), Convertir en oportunidad.
  Todas las escrituras por `durablePost`.
- Exportar CSV de la vista filtrada (admin).
- Sumar `empresas` a `MODULES` y el ítem al sidebar (icono `Building2`).

### 12. Verificación final

- `npm run typecheck`, `npm run lint`, `npx vitest run src/lib/prospecting` y la suite
  completa (las 2 fallas conocidas de timezone no cuentan).
- Revisión con los agentes `database-reviewer` (migración) y `security-reviewer`
  (endpoints + RLS).
- Prueba manual en `npm run dev` **contra producción** (no hay staging): requiere la
  migración aplicada, así que va recién después del OK para aplicar 057. Una búsqueda
  real chica (≈ US$ 0,002) y una corrida del cron con tope bajo (`PROSPECTING_DAILY_CAP_USD=0.2`).
- Validación del piloto: 20 empresas reales → medir % con correo, % verificado, % con
  empleados. Con ese número se decide si vale la pena la fase 2 tal como está pensada.

## Puntos que requieren OK del usuario durante la ejecución

1. Aplicar la migración 057 en producción.
2. La prueba de enriquecimiento con `{domain, name}` (< US$ 0,10).
3. La prueba manual end-to-end contra producción.
4. Cualquier commit.

## Fuera de esta fase

Envío automático, lectura de respuestas, bajas, casillas conectadas (fase 2) y métricas
(fase 3).
