// ============================================================
// Adaptador Supabase del puerto LeadRepository (service-role).
//
// Corre con la clave de servicio (bypassa RLS) desde el cron y el
// script histórico. Cada instancia está ligada a una fuente
// (account_id, owner_user_id, pipeline destino).
//
// Reusa la dedupe de contactos de 022 (findExistingContact) para no
// fragmentar contactos entre formularios (B4).
// ============================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import { findExistingContact, isUniqueViolation } from "@/lib/contacts/dedupe";
import type {
  AssignEventKind,
  ClaimedLead,
  ColumnMapping,
  EligibleAgent,
  LeadAttribution,
  LeadRepository,
  LeadSourceConfig,
  OpenPackage,
  StaleLead,
} from "./types";

const DEAL_CURRENCY = "ARS";
/** Umbral de "sin trabajar" para el reclamo (días). */
const STALE_DAYS = 3;
/** Página de candidatos del reclamo (tope de filas de PostgREST). */
const RECLAIM_PAGE = 1000;
/** Ids por request en primeClaims (acota el largo de la URL del `in`). */
const PRIME_CHUNK = 200;

export function createLeadRepository(
  admin: SupabaseClient,
  source: LeadSourceConfig,
): LeadRepository {
  const { accountId, ownerUserId, id: sourceId, pipelineId, defaultStageId } = source;

  /** Cache de custom_field ids por field_name (dentro de una corrida). */
  const fieldCache = new Map<string, string>();
  let fieldsPrimed = false;

  /** Trae de una vez los campos de la cuenta (son pocas decenas de filas). */
  async function primeCustomFields(): Promise<void> {
    if (fieldsPrimed) return;
    const { data, error } = await admin
      .from("custom_fields")
      .select("id, field_name")
      .eq("account_id", accountId);
    if (error) throw error;
    for (const f of data ?? []) {
      const name = f.field_name as string;
      // Igual que ensureCustomField: ante nombres repetidos, gana el primero.
      if (!fieldCache.has(name)) fieldCache.set(name, f.id as string);
    }
    fieldsPrimed = true;
  }

  async function ensureCustomField(fieldName: string): Promise<string> {
    const cached = fieldCache.get(fieldName);
    if (cached) return cached;

    const { data: existing } = await admin
      .from("custom_fields")
      .select("id")
      .eq("account_id", accountId)
      .eq("field_name", fieldName)
      .limit(1)
      .maybeSingle();

    if (existing?.id) {
      fieldCache.set(fieldName, existing.id as string);
      return existing.id as string;
    }

    const { data: created, error } = await admin
      .from("custom_fields")
      .insert({
        account_id: accountId,
        user_id: ownerUserId,
        field_name: fieldName,
        field_type: "text",
      })
      .select("id")
      .single();
    if (error) throw error;
    fieldCache.set(fieldName, created.id as string);
    return created.id as string;
  }

  /**
   * Leads ya PROCESADOS, precargados por primeClaims (dentro de una corrida).
   * Solo se cachea 'processed': un 'claimed' a medio hacer tiene que pasar
   * por la base para reanudar con el checkpoint real.
   */
  const claimCache = new Map<string, ClaimedLead>();

  return {
    async primeClaims(metaLeadIds: string[]): Promise<void> {
      const ids = [...new Set(metaLeadIds)].filter((id) => id && !claimCache.has(id));
      for (let i = 0; i < ids.length; i += PRIME_CHUNK) {
        const { data, error } = await admin
          .from("leads")
          .select("id, meta_lead_id, contact_id, deal_id, sheet_status, synced_stage_id")
          .eq("account_id", accountId)
          .eq("status", "processed")
          .in("meta_lead_id", ids.slice(i, i + PRIME_CHUNK));
        if (error) throw error;
        for (const row of data ?? []) {
          claimCache.set(row.meta_lead_id as string, {
            leadId: row.id as string,
            status: "processed",
            isNew: false,
            dealId: (row.deal_id as string | null) ?? null,
            contactId: (row.contact_id as string | null) ?? null,
            sheetStatus: (row.sheet_status as string | null) ?? null,
            syncedStageId: (row.synced_stage_id as string | null) ?? null,
          });
        }
      }
    },

    async claimLead(metaLeadId: string): Promise<ClaimedLead> {
      const cached = claimCache.get(metaLeadId);
      if (cached) return cached;

      // INSERT ... ON CONFLICT DO NOTHING (ignoreDuplicates).
      const { data: inserted, error } = await admin
        .from("leads")
        .upsert(
          {
            account_id: accountId,
            source_id: sourceId,
            meta_lead_id: metaLeadId,
            status: "claimed",
          },
          { onConflict: "account_id,meta_lead_id", ignoreDuplicates: true },
        )
        .select("id, status, contact_id, deal_id, sheet_status, synced_stage_id");
      if (error) throw error;

      if (inserted && inserted.length > 0) {
        const row = inserted[0];
        return {
          leadId: row.id as string,
          status: row.status as "claimed" | "processed",
          isNew: true,
          dealId: (row.deal_id as string | null) ?? null,
          contactId: (row.contact_id as string | null) ?? null,
          sheetStatus: (row.sheet_status as string | null) ?? null,
          syncedStageId: (row.synced_stage_id as string | null) ?? null,
        };
      }

      // Conflicto: ya existía. Traer el estado actual para reanudar/saltar.
      const { data: found, error: findErr } = await admin
        .from("leads")
        .select("id, status, contact_id, deal_id, sheet_status, synced_stage_id")
        .eq("account_id", accountId)
        .eq("meta_lead_id", metaLeadId)
        .single();
      if (findErr) throw findErr;
      return {
        leadId: found.id as string,
        status: found.status as "claimed" | "processed",
        isNew: false,
        dealId: (found.deal_id as string | null) ?? null,
        contactId: (found.contact_id as string | null) ?? null,
        sheetStatus: (found.sheet_status as string | null) ?? null,
        syncedStageId: (found.synced_stage_id as string | null) ?? null,
      };
    },

    async findOrCreateContact({ phoneE164, phoneRaw, name, email }) {
      const phoneToStore = phoneE164 || phoneRaw || "";

      if (phoneToStore) {
        const existing = await findExistingContact(admin, accountId, phoneToStore);
        if (existing) return { id: existing.id };
      }

      const insertRow = {
        account_id: accountId,
        user_id: ownerUserId,
        phone: phoneToStore,
        name: name ?? null,
        email: email ?? null,
      };
      const { data, error } = await admin
        .from("contacts")
        .insert(insertRow)
        .select("id")
        .single();

      if (error) {
        // Carrera: otro proceso lo insertó entre el find y el insert.
        if (isUniqueViolation(error) && phoneToStore) {
          const again = await findExistingContact(admin, accountId, phoneToStore);
          if (again) return { id: again.id };
        }
        throw error;
      }
      return { id: data.id as string };
    },

    async setCustomValues(contactId, values) {
      const entries = Object.entries(values).filter(([, value]) => !!value);
      if (entries.length === 0) return;
      // Dos idas a la base en total, no dos por campo: un pedido de la landing
      // trae ~10 campos y, de a uno, la persona esperaba 5-10 s la confirmación.
      await primeCustomFields();
      const rows: { contact_id: string; custom_field_id: string; value: string }[] = [];
      for (const [label, value] of entries) {
        // Solo consulta/crea si el campo todavía no existe en la cuenta.
        rows.push({
          contact_id: contactId,
          custom_field_id: await ensureCustomField(label),
          value,
        });
      }
      const { error } = await admin
        .from("contact_custom_values")
        .upsert(rows, { onConflict: "contact_id,custom_field_id" });
      if (error) throw error;
    },

    async addNote(contactId, text) {
      if (!text) return;
      const { error } = await admin.from("contact_notes").insert({
        account_id: accountId,
        contact_id: contactId,
        user_id: ownerUserId,
        note_text: text,
      });
      if (error) throw error;
    },

    async createDeal({ leadId, contactId, title, stageId }) {
      const stage = stageId ?? defaultStageId;
      const { data, error } = await admin
        .from("deals")
        .insert({
          account_id: accountId,
          user_id: ownerUserId,
          pipeline_id: pipelineId,
          stage_id: stage,
          contact_id: contactId,
          title: title || "Lead de Meta",
          value: 0,
          currency: DEAL_CURRENCY,
          // 002 restringe deals.status a open/won/lost.
          status: "open",
        })
        .select("id")
        .single();
      if (error) throw error;

      // Checkpoint de reanudación: linkear el deal al lead enseguida.
      await admin.from("leads").update({ deal_id: data.id }).eq("id", leadId);
      return { id: data.id as string, stageId: stage };
    },

    async setLeadContact(leadId, contactId) {
      const { error } = await admin
        .from("leads")
        .update({ contact_id: contactId })
        .eq("id", leadId);
      if (error) throw error;
    },

    async listEligibleAgents(): Promise<EligibleAgent[]> {
      const { data: members, error: membersError } = await admin
        .from("profiles")
        .select("user_id, lead_cap, receiving_since")
        .eq("account_id", accountId)
        .eq("is_lead_buyer", true)
        .eq("receiving_leads", true)
        .eq("blocked", false);
      if (membersError) throw membersError;
      const rows = (members ?? []) as { user_id: string; lead_cap: number | null; receiving_since: string | null }[];
      if (rows.length === 0) return [];

      // Carga para el reparto = leads RECIBIDOS en el ciclo actual (desde
      // receiving_since), NO el backlog histórico de deals abiertos. Así dos
      // asesoras que arrancan juntas se alternan de a uno; el backlog viejo de
      // una NO hace que todo caiga en la otra. Es el MISMO contador que el
      // cupo, con lo que ambos quedan consistentes.
      const out: EligibleAgent[] = [];
      for (const r of rows) {
        const since = r.receiving_since ?? "1970-01-01";
        const { count: assigned, error: assignedError } = await admin.from("activity_log")
          .select("id", { count: "exact", head: true })
          .eq("user_id", r.user_id).eq("action", "lead_assigned").gte("created_at", since);
        if (assignedError) throw assignedError;
        const { count: reclaimed, error: reclaimedError } = await admin.from("activity_log")
          .select("id", { count: "exact", head: true })
          .eq("user_id", r.user_id).eq("action", "lead_reclaimed").gte("created_at", since);
        if (reclaimedError) throw reclaimedError;
        const received = (assigned ?? 0) - (reclaimed ?? 0);
        if (r.lead_cap != null && received >= r.lead_cap) continue; // auto-apagado por cupo

        // Turno de la rotación 1-a-1: cuándo recibió su último lead. Se mira
        // dentro del ciclo actual, igual que el contador, para que reanudar
        // la recepción no arrastre la fecha de un ciclo viejo.
        const { data: last, error: lastError } = await admin.from("activity_log")
          .select("created_at")
          .eq("user_id", r.user_id).eq("action", "lead_assigned").gte("created_at", since)
          .order("created_at", { ascending: false }).limit(1).maybeSingle();
        if (lastError) throw lastError;

        out.push({
          userId: r.user_id,
          openDeals: received,
          lastAssignedAt: (last?.created_at as string | null) ?? null,
        });
      }
      return out;
    },

    async listOpenPackages() {
      // Tandas abiertas de la cuenta + sus compradores habilitados. El gate de
      // habilitación es el MISMO que el del pozo común (is_lead_buyer +
      // receiving_leads + no bloqueado): el toggle "Recibe leads" tiene que
      // frenar la entrega también en modo cuota, si no deja de ser un corte.
      const { data: pkgs, error: pkgErr } = await admin
        .from("lead_packages")
        .select("id, buyer_user_id, leads_target, created_at, last_delivered_at")
        .eq("account_id", accountId)
        .eq("status", "open")
        .order("created_at", { ascending: true });
      if (pkgErr) throw pkgErr;
      if ((pkgs ?? []).length === 0) return [];

      const buyerIds = [...new Set((pkgs ?? []).map((p) => p.buyer_user_id as string))];
      const { data: buyers, error: buyerErr } = await admin
        .from("profiles")
        .select("user_id")
        .eq("account_id", accountId)
        .in("user_id", buyerIds)
        .eq("is_lead_buyer", true)
        .eq("receiving_leads", true)
        .eq("blocked", false);
      if (buyerErr) throw buyerErr;
      const enabled = new Set((buyers ?? []).map((b) => b.user_id as string));

      const out: OpenPackage[] = [];
      for (const p of pkgs ?? []) {
        if (!enabled.has(p.buyer_user_id as string)) continue;
        // Entregados = leads ya sellados contra esta tanda.
        const { count, error: cErr } = await admin
          .from("leads")
          .select("id", { count: "exact", head: true })
          .eq("account_id", accountId)
          .eq("package_id", p.id as string);
        if (cErr) throw cErr;
        out.push({
          packageId: p.id as string,
          buyerUserId: p.buyer_user_id as string,
          leadsTarget: Number(p.leads_target),
          delivered: count ?? 0,
          createdAt: p.created_at as string,
          lastDeliveredAt: (p.last_delivered_at as string | null) ?? null,
        });
      }
      return out;
    },

    async markPackageCompleted(packageId: string) {
      const { error } = await admin
        .from("lead_packages")
        .update({ status: "completed", completed_at: new Date().toISOString() })
        .eq("id", packageId)
        .eq("account_id", accountId)
        .eq("status", "open"); // idempotente: si ya está cerrada, no toca nada
      if (error) throw error;
    },

    async sealLeadPackage(leadId: string, packageId: string) {
      const { data, error } = await admin
        .from("leads")
        .update({ package_id: packageId })
        .eq("id", leadId)
        .eq("account_id", accountId)
        .is("package_id", null) // no re-sella un lead ya entregado
        .select("id");
      if (error) throw error;
      // Sólo corre el turno si el sello ocurrió de verdad: si el lead ya
      // estaba entregado, la tanda no recibió nada y no le toca esperar.
      if ((data ?? []).length === 0) return;

      const { error: stampError } = await admin
        .from("lead_packages")
        .update({ last_delivered_at: new Date().toISOString() })
        .eq("id", packageId)
        .eq("account_id", accountId);
      if (stampError) throw stampError;
    },

    async assignDealIfUnassigned(dealId, userId) {
      const { data, error } = await admin
        .from("deals")
        .update({ assigned_agent_id: userId, assigned_at: new Date().toISOString() })
        .eq("id", dealId)
        .is("assigned_agent_id", null)
        .select("id");
      if (error) throw error;
      return (data?.length ?? 0) > 0;
    },

    async recordAssignEvent(userId: string, dealId: string, kind: AssignEventKind) {
      const { error } = await admin.from("activity_log").insert({
        account_id: accountId, user_id: userId, deal_id: dealId, action: kind, meta: {},
      });
      if (error) throw error;
    },

    async unassignDeal(dealId: string) {
      const { error } = await admin.from("deals").update({ assigned_agent_id: null }).eq("id", dealId);
      if (error) throw error;
    },

    async listStaleAssignedLeads(reclaimAfterIso: string): Promise<StaleLead[]> {
      const { data: initial, error: initialError } = await admin.from("pipeline_stages")
        .select("id").eq("pipeline_id", pipelineId).order("position", { ascending: true }).limit(1).maybeSingle();
      if (initialError) throw initialError;
      const initialStageId = initial?.id as string | undefined;
      if (!initialStageId) return [];
      const cutoffIso = new Date(Date.now() - STALE_DAYS * 86400_000).toISOString();
      // Todo en UN request: de cada deal, la última nota y la última etiqueta
      // del contacto. De a uno eran 100 requests por corrida (el 58 % de los
      // registros que agotaron la cuota de Supabase en diciembre de 2026).
      //
      // Se leen TODOS los candidatos: con un tope fijo, los ya trabajados que
      // siguen en la primera etapa lo llenaban y los demás nunca se miraban
      // (no se liberó ninguno entre septiembre y diciembre de 2026).
      const page = (from: number) => admin.from("deals")
        .select(
          "id, assigned_agent_id, created_at, assigned_at, contact_id, leads(id), contact:contacts(name, contact_notes(created_at), contact_tags(created_at))",
        )
        .eq("account_id", accountId).eq("pipeline_id", pipelineId).eq("stage_id", initialStageId)
        .not("assigned_agent_id", "is", null)
        .gt("created_at", reclaimAfterIso)   // gate: excluye backlog histórico
        .lt("assigned_at", cutoffIso)         // más viejo que el umbral de reclamo (por asignación, no creación)
        .order("created_at", { referencedTable: "contact.contact_notes", ascending: false })
        .limit(1, { referencedTable: "contact.contact_notes" })
        .order("created_at", { referencedTable: "contact.contact_tags", ascending: false })
        .limit(1, { referencedTable: "contact.contact_tags" })
        .order("id")
        .range(from, from + RECLAIM_PAGE - 1);

      type Stamp = { created_at: string };
      type Row = {
        id: string;
        assigned_agent_id: string;
        created_at: string;
        assigned_at: string | null;
        contact_id: string | null;
        leads: { id: string }[] | { id: string } | null;
        contact: { name: string | null; contact_notes: Stamp[]; contact_tags: Stamp[] } | null;
      };
      const deals: Row[] = [];
      for (let from = 0; ; from += RECLAIM_PAGE) {
        const { data, error } = await page(from);
        if (error) throw error;
        deals.push(...((data ?? []) as unknown as Row[]));
        if ((data ?? []).length < RECLAIM_PAGE) break;
      }

      const out: StaleLead[] = [];
      for (const d of deals) {
        // "Trabajado" = nota manual, click-to-chat (contact_notes) o una
        // ETIQUETA puesta DESPUÉS de la asignación actual. Etiquetar es señal
        // suficiente de que el asesor lo miró: no hace falta que además le
        // mueva la etapa.
        //
        // El corte es "después de la asignación actual", no "tiene alguna":
        // si no, un lead reasignado arrastraría el trabajo del asesor
        // anterior y nunca se liberaría.
        //
        // (activity_log no sirve como señal: la auto-asignación del router
        // también registra "lead_assigned" ahí, lo que marcaría todo lead
        // recién asignado como "trabajado" al instante.)
        const since = Date.parse(d.assigned_at ?? d.created_at);
        const worked = [...(d.contact?.contact_notes ?? []), ...(d.contact?.contact_tags ?? [])].some(
          (x) => Date.parse(x.created_at) > since,
        );
        if (worked) continue;
        const lead = Array.isArray(d.leads) ? d.leads[0] : d.leads;
        if (!lead) continue;
        out.push({
          leadId: lead.id,
          dealId: d.id,
          contactId: d.contact_id,
          contactName: d.contact?.name ?? null,
          assignedAgentId: d.assigned_agent_id,
        });
      }
      return out;
    },

    async listAccountAdmins() {
      const { data, error } = await admin
        .from("profiles")
        .select("user_id, account_role")
        .eq("account_id", accountId)
        .in("account_role", ["owner", "admin"])
        .eq("blocked", false);
      if (error) throw error;
      return (data ?? []).map((r) => r.user_id as string);
    },

    async getAgentName(userId: string) {
      const { data, error } = await admin
        .from("profiles")
        .select("full_name")
        .eq("account_id", accountId)
        .eq("user_id", userId)
        .maybeSingle();
      if (error) throw error;
      return (data?.full_name as string | null) ?? null;
    },

    async notifyLeadReclaimed(input) {
      // Best effort: que falle un aviso no puede dejar el lead a medio
      // liberar. El deal ya quedó sin asignar, que es lo que importa.
      const { error } = await admin.from("notifications").insert({
        account_id: accountId,
        user_id: input.userId,
        type: "lead_reclaimed",
        lead_id: input.leadId,
        contact_id: input.contactId,
        actor_user_id: null, // lo hizo el sistema, no una persona
        title: input.title,
        body: input.body,
      });
      if (error) {
        console.error("[reclaim] no se pudo notificar:", error.message);
      }
    },

    async getDealStage(dealId) {
      const { data, error } = await admin
        .from("deals")
        .select("stage_id")
        .eq("id", dealId)
        .maybeSingle();
      if (error) throw error;
      return (data?.stage_id as string | null) ?? null;
    },

    async moveDealStage(dealId, stageId) {
      const { error } = await admin
        .from("deals")
        .update({ stage_id: stageId, updated_at: new Date().toISOString() })
        .eq("id", dealId);
      if (error) throw error;
    },

    async recordSheetStatus(leadId, sheetStatus, syncedStageId) {
      const { error } = await admin
        .from("leads")
        .update({
          sheet_status: sheetStatus,
          synced_stage_id: syncedStageId,
          updated_at: new Date().toISOString(),
        })
        .eq("id", leadId);
      if (error) throw error;
    },

    async finalizeLead(leadId, data) {
      const a: LeadAttribution = data.attribution;
      const { error } = await admin
        .from("leads")
        .update({
          status: "processed",
          phone_valid: data.phoneValid,
          sheet_status: data.sheetStatus,
          synced_stage_id: data.syncedStageId,
          platform: a.platform,
          is_organic: a.isOrganic,
          campaign_id: a.campaignId,
          campaign_name: a.campaignName,
          adset_id: a.adsetId,
          adset_name: a.adsetName,
          ad_id: a.adId,
          ad_name: a.adName,
          form_id: a.formId,
          form_name: a.formName,
          lead_created_time: data.leadCreatedTime,
          raw_payload: data.rawPayload,
          updated_at: new Date().toISOString(),
        })
        .eq("id", leadId);
      if (error) throw error;
    },

    async quarantine(rawRow, reason) {
      const { error } = await admin.from("lead_intake_errors").insert({
        account_id: accountId,
        source_id: sourceId,
        raw_row: rawRow,
        reason,
      });
      if (error) throw error;
    },
  };
}

// ------------------------------------------------------------
// Carga de fuentes activas (para el cron).
// ------------------------------------------------------------
export async function loadActiveGoogleSheetSources(
  admin: SupabaseClient,
): Promise<LeadSourceConfig[]> {
  const { data, error } = await admin
    .from("lead_sources")
    .select(
      "id, account_id, owner_user_id, name, spreadsheet_id, sheet_gid, column_mapping, pipeline_id, default_stage_id, auto_assign, assignment_strategy",
    )
    .eq("kind", "google_sheet")
    .eq("active", true);
  if (error) throw error;

  return (data ?? []).map((r) => ({
    id: r.id as string,
    accountId: r.account_id as string,
    ownerUserId: r.owner_user_id as string,
    name: r.name as string,
    spreadsheetId: (r.spreadsheet_id as string | null) ?? null,
    sheetGid: (r.sheet_gid as string | null) ?? null,
    columnMapping: (r.column_mapping as ColumnMapping) ?? {},
    pipelineId: r.pipeline_id as string,
    defaultStageId: r.default_stage_id as string,
    autoAssign: (r.auto_assign as boolean) ?? true,
    assignmentStrategy:
      (r.assignment_strategy as "least_loaded" | "quota") ?? "least_loaded",
  }));
}

// ------------------------------------------------------------
// Fuentes meta_api (polling directo a la Graph API).
// ------------------------------------------------------------
export interface MetaApiSourceConfig {
  id: string;
  accountId: string;
  ownerUserId: string;
  name: string;
  pageId: string;
  /** Ids elegidos; [] = todos los formularios ACTIVE de la página. */
  formIds: string[];
  columnMapping: ColumnMapping;
  pipelineId: string;
  defaultStageId: string;
  autoAssign: boolean;
  assignmentStrategy: "least_loaded" | "quota";
}

export async function loadActiveMetaApiSources(
  admin: SupabaseClient,
): Promise<MetaApiSourceConfig[]> {
  const { data, error } = await admin
    .from("lead_sources")
    .select(
      "id, account_id, owner_user_id, name, meta_page_id, meta_form_ids, column_mapping, pipeline_id, default_stage_id, auto_assign, assignment_strategy",
    )
    .eq("kind", "meta_api")
    .eq("active", true);
  if (error) throw error;

  return (data ?? []).flatMap((r) => {
    if (!r.meta_page_id) return [];
    return [
      {
        id: r.id as string,
        accountId: r.account_id as string,
        ownerUserId: r.owner_user_id as string,
        name: r.name as string,
        pageId: r.meta_page_id as string,
        formIds: Array.isArray(r.meta_form_ids) ? (r.meta_form_ids as string[]) : [],
        columnMapping: (r.column_mapping as ColumnMapping) ?? {},
        pipelineId: r.pipeline_id as string,
        defaultStageId: r.default_stage_id as string,
        autoAssign: (r.auto_assign as boolean) ?? true,
        assignmentStrategy:
          (r.assignment_strategy as "least_loaded" | "quota") ?? "least_loaded",
      },
    ];
  });
}

/** Adapta una fuente meta_api al shape que espera createLeadRepository. */
export function metaSourceAsLeadSource(s: MetaApiSourceConfig): LeadSourceConfig {
  return {
    id: s.id,
    accountId: s.accountId,
    ownerUserId: s.ownerUserId,
    name: s.name,
    spreadsheetId: null,
    sheetGid: null,
    columnMapping: s.columnMapping,
    pipelineId: s.pipelineId,
    defaultStageId: s.defaultStageId,
    autoAssign: s.autoAssign,
    assignmentStrategy: s.assignmentStrategy,
  };
}

// ------------------------------------------------------------
// Bitácora de corrida del cron (health-check, B12).
// ------------------------------------------------------------
export interface SyncRunTotals {
  rowsRead: number;
  claimed: number;
  processed: number;
  quarantined: number;
  stageSynced: number;
  errors: number;
  ok: boolean;
  message?: string;
}

export async function recordSyncRun(
  admin: SupabaseClient,
  accountId: string | null,
  sourceId: string | null,
  startedAt: string,
  totals: SyncRunTotals,
): Promise<void> {
  await admin.from("lead_sync_runs").insert({
    account_id: accountId,
    source_id: sourceId,
    started_at: startedAt,
    finished_at: new Date().toISOString(),
    rows_read: totals.rowsRead,
    claimed: totals.claimed,
    processed: totals.processed,
    quarantined: totals.quarantined,
    stage_synced: totals.stageSynced,
    errors: totals.errors,
    ok: totals.ok,
    message: totals.message ?? null,
  });
}
