import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/automations/admin-client";
import {
  createLeadRepository,
  loadActiveGoogleSheetSources,
  loadActiveMetaApiSources,
  metaSourceAsLeadSource,
  recordSyncRun,
  type MetaApiSourceConfig,
  type SyncRunTotals,
} from "@/lib/leads/repository";
import { fetchSheetRows } from "@/lib/leads/google-sheets";
import { createLeadMapper } from "@/lib/leads/mapping";
import {
  fetchFormLeads,
  fetchPageForms,
  getPageAccessToken,
  mapApiLead,
} from "@/lib/leads/meta-api";
import { ingestLead } from "@/lib/leads/ingest";
import { reconcileAllCapi } from "@/lib/leads/capi";
import { landingCapiTarget } from "@/lib/leads/web-capi";
import { reclaimStaleLeads } from "@/lib/leads/reclaim";
import { createThrottle } from "@/lib/leads/throttle";
import { syncCampaignInsights } from "@/lib/leads/insights";
import { notifyNewLeads, notifyReclaimedLeads } from "@/lib/push/lead-alerts";

// Node runtime: usamos node:crypto (JWT de Google + SHA-256 de CAPI).
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Reclamo: solo sobre leads creados desde que el feature está vivo (excluye el
// backlog histórico). La ventana de inactividad en sí son STALE_DAYS días
// desde la asignación (ver repository.ts) — esto es el corte de arranque.
//
// Movido al 2026-12-26 a pedido de Marcelo: el control estuvo trabado desde
// septiembre y, al destrabarlo, los leads viejos sin trabajar NO se liberan.
const RECLAIM_AFTER_ISO = "2026-12-26T19:27:00Z";
// Activo: el lead sin trabajar queda SIN ASIGNAR y se le avisa al admin. Ya
// no se reasigna solo a otro asesor.
const RECLAIM_DRY_RUN = false;

// El reclamo se mide en días y Meta no necesita las conversiones al minuto:
// correrlos en cada pasada (cada 5 min) agotaba la cuota de registros.
const reclaimThrottle = createThrottle(60);
const capiThrottle = createThrottle(30);

/**
 * Cron de ingesta de leads de Meta (Fase 1 = Google Sheets) + feedback
 * CAPI. Pensado para un schedule (Vercel Cron / pinger). Protegido por
 * `x-cron-secret` contra LEADS_CRON_SECRET (cae a AUTOMATION_CRON_SECRET
 * para reusar el que ya exista). Copia el patrón de
 * src/app/api/automations/cron/route.ts.
 *
 * Relee el rango completo de cada hoja cada vez (sin watermark, B2);
 * la idempotencia la garantiza el claim sobre meta_lead_id.
 */
export async function GET(request: Request) {
  const expected =
    process.env.LEADS_CRON_SECRET ?? process.env.AUTOMATION_CRON_SECRET;
  if (!expected) {
    return NextResponse.json({ error: "cron not configured" }, { status: 503 });
  }
  if (request.headers.get("x-cron-secret") !== expected) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = supabaseAdmin();

  // Marca de inicio de la corrida + cuentas con leads nuevos: al final
  // se manda UN push agrupado por agente (ver notifyNewLeads).
  const runStartedAt = new Date().toISOString();
  const newLeadAccounts = new Set<string>();

  let sources;
  try {
    sources = await loadActiveGoogleSheetSources(admin);
  } catch (err) {
    console.error("[leads/sync] no se pudieron cargar las fuentes:", err);
    return NextResponse.json({ error: "could not load sources" }, { status: 500 });
  }

  const reclaimDue = reclaimThrottle.due();
  let reclaimRan = false;
  const perSource: Array<{ source: string } & SyncRunTotals> = [];

  for (const source of sources) {
    const startedAt = new Date().toISOString();
    const totals: SyncRunTotals = {
      rowsRead: 0,
      claimed: 0,
      processed: 0,
      quarantined: 0,
      stageSynced: 0,
      errors: 0,
      ok: true,
    };

    try {
      if (!source.spreadsheetId) {
        throw new Error("fuente sin spreadsheet_id");
      }
      const raw = await fetchSheetRows(source.spreadsheetId, source.sheetGid);
      totals.rowsRead = raw.rows.length;

      const { mapRow } = createLeadMapper(raw, source.columnMapping);
      const repo = createLeadRepository(admin, source);

      // La hoja se relee entera en cada corrida: sin esta precarga cada fila
      // ya ingestada cuesta 2 requests a Supabase, cada pocos minutos.
      await repo.primeClaims?.(
        raw.rows.flatMap((row) => {
          const id = mapRow(row).lead?.metaLeadId;
          return id ? [id] : [];
        }),
      );

      for (const row of raw.rows) {
        try {
          const { lead, error } = mapRow(row);
          if (error || !lead) {
            const obj: Record<string, string> = {};
            raw.headers.forEach((h, i) => {
              obj[h || `col_${i}`] = (row[i] ?? "").trim();
            });
            await repo.quarantine(obj, error ?? "fila no mapeable");
            totals.quarantined++;
            continue;
          }
          const result = await ingestLead(repo, lead, {
            autoAssign: source.autoAssign,
            assignmentStrategy: source.assignmentStrategy,
            statusToStage: source.columnMapping.statusToStage,
          });
          if (result.outcome === "processed") {
            totals.claimed++;
            totals.processed++;
          } else if (result.outcome === "resumed") {
            totals.processed++;
          } else if (result.outcome === "stage_synced") {
            totals.stageSynced++;
          }
          // "skipped_duplicate" -> ya estaba, no cuenta.
        } catch (rowErr) {
          totals.errors++;
          console.error("[leads/sync] error en fila:", rowErr);
        }
      }

      if (reclaimDue) {
        const reclaim = await reclaimStaleLeads(repo, {
          reclaimAfterIso: RECLAIM_AFTER_ISO,
          dryRun: RECLAIM_DRY_RUN,
        });
        console.log(
          `[sync] reclaim candidates=${reclaim.candidates} reclaimed=${reclaim.reclaimed} (dryRun=${RECLAIM_DRY_RUN})`,
        );
        // Un push por corrida para los admins (la notificación in-app ya la
        // dejó reclaimStaleLeads, una por lead para poder abrir cada uno).
        if (reclaim.freed.length > 0) {
          await notifyReclaimedLeads(admin, await repo.listAccountAdmins(), reclaim.freed);
        }
        reclaimRan = true;
      }
    } catch (srcErr) {
      totals.ok = false;
      totals.message =
        srcErr instanceof Error ? srcErr.message : String(srcErr);
      console.error(`[leads/sync] error en fuente ${source.id}:`, srcErr);
    }

    await recordSyncRun(admin, source.accountId, source.id, startedAt, totals);
    perSource.push({ source: source.name, ...totals });
    if (totals.claimed > 0) newLeadAccounts.add(source.accountId);
  }

  // ------------------------------------------------------------
  // Fuentes meta_api: polling directo a la Graph API.
  // ------------------------------------------------------------
  let metaSources: MetaApiSourceConfig[];
  try {
    metaSources = await loadActiveMetaApiSources(admin);
  } catch (err) {
    console.error("[leads/sync] no se pudieron cargar fuentes meta_api:", err);
    metaSources = [];
  }

  for (const source of metaSources) {
    const startedAt = new Date().toISOString();
    const totals: SyncRunTotals = {
      rowsRead: 0,
      claimed: 0,
      processed: 0,
      quarantined: 0,
      stageSynced: 0,
      errors: 0,
      ok: true,
    };

    try {
      const pageToken = await getPageAccessToken(source.pageId);

      // Formularios: los elegidos, o todos los ACTIVE de la página.
      let formIds = source.formIds;
      let formNames = new Map<string, string>();
      const allForms = await fetchPageForms(source.pageId);
      formNames = new Map(allForms.map((f) => [f.id, f.name]));
      if (formIds.length === 0) {
        formIds = allForms.filter((f) => f.status === "ACTIVE").map((f) => f.id);
      }

      const repo = createLeadRepository(admin, metaSourceAsLeadSource(source));

      for (const formId of formIds) {
        let after: string | null = null;
        // Backstop: máx. 25 páginas (2.500 leads) por form por corrida.
        for (let page = 0; page < 25; page++) {
          const batch = await fetchFormLeads(formId, pageToken, after);
          if (batch.leads.length === 0) break;
          totals.rowsRead += batch.leads.length;

          // Un request por página en vez de 2 por lead ya ingestado.
          await repo.primeClaims?.(batch.leads.map((l) => `l:${l.id}`));

          let duplicates = 0;
          for (const rawLead of batch.leads) {
            try {
              const lead = mapApiLead(
                rawLead,
                formNames.get(formId) ?? null,
                source.columnMapping,
              );
              const result = await ingestLead(repo, lead, {
                autoAssign: source.autoAssign,
                assignmentStrategy: source.assignmentStrategy,
              });
              if (result.outcome === "processed") {
                totals.claimed++;
                totals.processed++;
              } else if (result.outcome === "resumed") {
                totals.processed++;
              } else if (result.outcome === "skipped_duplicate") {
                duplicates++;
              }
            } catch (rowErr) {
              totals.errors++;
              console.error("[leads/sync] error en lead de meta_api:", rowErr);
            }
          }

          // Los leads vienen descendentes por fecha: si la página entera
          // ya estaba ingestada, lo anterior también -> cortar el form.
          if (duplicates === batch.leads.length) break;
          if (!batch.after) break;
          after = batch.after;
        }
      }

      if (reclaimDue) {
        const reclaim = await reclaimStaleLeads(repo, {
          reclaimAfterIso: RECLAIM_AFTER_ISO,
          dryRun: RECLAIM_DRY_RUN,
        });
        console.log(
          `[sync] reclaim candidates=${reclaim.candidates} reclaimed=${reclaim.reclaimed} (dryRun=${RECLAIM_DRY_RUN})`,
        );
        // Un push por corrida para los admins (la notificación in-app ya la
        // dejó reclaimStaleLeads, una por lead para poder abrir cada uno).
        if (reclaim.freed.length > 0) {
          await notifyReclaimedLeads(admin, await repo.listAccountAdmins(), reclaim.freed);
        }
        reclaimRan = true;
      }
    } catch (srcErr) {
      totals.ok = false;
      totals.message = srcErr instanceof Error ? srcErr.message : String(srcErr);
      console.error(`[leads/sync] error en fuente meta_api ${source.id}:`, srcErr);
    }

    await recordSyncRun(admin, source.accountId, source.id, startedAt, totals);
    perSource.push({ source: source.name, ...totals });
    if (totals.claimed > 0) newLeadAccounts.add(source.accountId);
  }

  // Feedback de conversión a Meta (idempotente).
  let capi = { candidates: 0, sent: 0, failed: 0, skipped: 0, errors: 0 };
  if (reclaimRan) reclaimThrottle.done();
  try {
    if (capiThrottle.due()) {
      capi = await reconcileAllCapi(admin, (accountId) => landingCapiTarget(admin, accountId));
      if (capi.errors === 0) capiThrottle.done();
    }
  } catch (capiErr) {
    capi.errors = 1;
    console.error("[leads/sync] error en reconciliación CAPI:", capiErr);
  }

  // Gasto por campaña (alimenta el costo Meta de la contabilidad) — best
  // effort: si la Graph API falla, la corrida de leads no se cae.
  let insights = { campaigns: 0, updated: 0, failed: 0 };
  try {
    insights = await syncCampaignInsights(admin);
  } catch (insErr) {
    console.error("[leads/sync] error sincronizando insights:", insErr);
  }

  // Push "nuevo lead" al teléfono — best effort, nunca voltea la corrida.
  try {
    for (const accountId of newLeadAccounts) {
      await notifyNewLeads(admin, accountId, runStartedAt);
    }
  } catch (pushErr) {
    console.error("[leads/sync] error enviando push:", pushErr);
  }

  return NextResponse.json({ sources: perSource, capi, insights });
}
