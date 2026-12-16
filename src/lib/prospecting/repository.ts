// ============================================================
// Acceso a la base del módulo de prospección (service role).
// Lo usan la búsqueda y el cron de enriquecimiento. Las escrituras de la
// vendedora (etapa, notas, etc.) van por sus endpoints bajo RLS.
// Selects con columnas mínimas: Supabase Free tiene 5 GB/mes de egress.
// ============================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import type { CompanyDraft } from "./maps";
import type { EnrichOutcome, FoundEmail, VerifyStatus } from "./enrich";
import { computePriority } from "./priority";
import { startOfArgentinaDayIso } from "./budget";

export interface InsertResult {
  inserted: number;
  duplicates: number;
}

/** Saca de la tanda los repetidos (por place_id o teléfono) dentro de la misma tanda. */
export function dedupeDrafts(drafts: CompanyDraft[]): CompanyDraft[] {
  const places = new Set<string>();
  const phones = new Set<string>();
  const out: CompanyDraft[] = [];
  for (const d of drafts) {
    // Solo los teléfonos válidos cuentan para el dedupe (igual que el índice
    // único parcial de 057): números basura no deben chocar entre sí.
    const phoneKey = d.phoneValid ? d.phoneDigits : null;
    if (places.has(d.placeId)) continue;
    if (phoneKey && phones.has(phoneKey)) continue;
    places.add(d.placeId);
    if (phoneKey) phones.add(phoneKey);
    out.push(d);
  }
  return out;
}

function draftRow(accountId: string, searchId: string | null, assignedTo: string | null, d: CompanyDraft) {
  return {
    account_id: accountId,
    search_id: searchId,
    place_id: d.placeId,
    name: d.name,
    category: d.category,
    address: d.address,
    city: d.city,
    province: d.province,
    phone_e164: d.phoneE164,
    phone_digits: d.phoneDigits,
    phone_valid: d.phoneValid,
    website: d.website,
    domain: d.domain,
    rating: d.rating,
    reviews: d.reviews,
    is_claimed: d.isClaimed,
    assigned_agent_id: assignedTo,
    priority: computePriority({
      hasValidEmail: false,
      hasAnyEmail: false,
      website: d.website,
      reviews: d.reviews,
      isClaimed: d.isClaimed,
      phoneValid: d.phoneValid,
      employeesEst: null,
      category: d.category,
    }),
  };
}

/**
 * Inserta empresas sin repetidos. Repetido = mismo place_id o mismo
 * teléfono que una empresa ya cargada en la cuenta (o en la misma tanda).
 */
export async function insertCompanies(
  admin: SupabaseClient,
  accountId: string,
  searchId: string | null,
  assignedTo: string | null,
  drafts: CompanyDraft[],
): Promise<InsertResult> {
  const unique = dedupeDrafts(drafts);
  if (unique.length === 0) return { inserted: 0, duplicates: drafts.length };

  const placeIds = unique.map((d) => d.placeId);
  const phones = unique
    .filter((d) => d.phoneValid)
    .map((d) => d.phoneDigits)
    .filter((p): p is string => Boolean(p));

  const existing = new Set<string>();
  const { data: byPlace, error: e1 } = await admin
    .from("companies").select("place_id").eq("account_id", accountId).in("place_id", placeIds);
  if (e1) throw e1;
  for (const r of byPlace ?? []) existing.add(`p:${r.place_id}`);
  if (phones.length > 0) {
    const { data: byPhone, error: e2 } = await admin
      .from("companies").select("phone_digits").eq("account_id", accountId).eq("phone_valid", true).in("phone_digits", phones);
    if (e2) throw e2;
    for (const r of byPhone ?? []) existing.add(`t:${r.phone_digits}`);
  }

  const fresh = unique.filter(
    (d) => !existing.has(`p:${d.placeId}`) && !(d.phoneValid && d.phoneDigits && existing.has(`t:${d.phoneDigits}`)),
  );
  if (fresh.length === 0) return { inserted: 0, duplicates: drafts.length };

  const rows = fresh.map((d) => draftRow(accountId, searchId, assignedTo, d));
  const { data, error } = await admin
    .from("companies")
    .upsert(rows, { onConflict: "account_id,place_id", ignoreDuplicates: true })
    .select("id");

  if (error) {
    // Carrera con otra búsqueda (choque de teléfono): de a una, saltando choques.
    if (error.code !== "23505") throw error;
    let inserted = 0;
    for (const row of rows) {
      const { error: e } = await admin.from("companies").insert(row);
      if (!e) inserted++;
      else if (e.code !== "23505") throw e;
    }
    return { inserted, duplicates: drafts.length - inserted };
  }
  const inserted = data?.length ?? 0;
  return { inserted, duplicates: drafts.length - inserted };
}

export interface TregCallRow {
  endpoint: string;
  costMicro: number;
  callId: string | null;
  ok: boolean;
  companyId?: string | null;
  searchId?: string | null;
}

export async function recordTregCalls(admin: SupabaseClient, accountId: string, calls: TregCallRow[]) {
  if (calls.length === 0) return;
  const { error } = await admin.from("prospect_treg_calls").insert(
    calls.map((c) => ({
      account_id: accountId,
      endpoint: c.endpoint,
      cost_micro: c.costMicro,
      call_id: c.callId,
      ok: c.ok,
      company_id: c.companyId ?? null,
      search_id: c.searchId ?? null,
    })),
  );
  if (error) throw error;
}

/** Gasto en treg de la cuenta desde las 00:00 de Argentina, en micro-USD. */
export async function spentTodayMicro(admin: SupabaseClient, accountId: string, now = new Date()) {
  const { data, error } = await admin
    .from("prospect_treg_calls")
    .select("cost_micro")
    .eq("account_id", accountId)
    .gte("created_at", startOfArgentinaDayIso(now));
  if (error) throw error;
  return (data ?? []).reduce((acc, r) => acc + (Number(r.cost_micro) || 0), 0);
}

export interface PendingCompany {
  id: string;
  account_id: string;
  name: string;
  domain: string | null;
  city: string | null;
  website: string | null;
  reviews: number;
  is_claimed: boolean;
  phone_valid: boolean;
  category: string | null;
  employees_est: number | null;
  enrich_attempts: number;
}

/** Cuentas con empresas pendientes de enriquecer (DISTINCT en SQL, migración 057). */
export async function accountsWithPending(admin: SupabaseClient): Promise<string[]> {
  const { data, error } = await admin.rpc("accounts_with_pending_companies");
  if (error) throw error;
  return ((data ?? []) as unknown[]).map((r) =>
    typeof r === "string" ? r : String((r as Record<string, unknown>).accounts_with_pending_companies),
  );
}

/** Una corrida que murió a mitad deja empresas en "running": vuelven a la cola. */
export const STALE_RUNNING_MS = 15 * 60_000;

export async function releaseStaleRunning(admin: SupabaseClient, now = Date.now()) {
  const { error } = await admin
    .from("companies")
    .update({ enrich_status: "pending" })
    .eq("enrich_status", "running")
    .lt("updated_at", new Date(now - STALE_RUNNING_MS).toISOString());
  if (error) throw error;
}

const PENDING_COLUMNS =
  "id, account_id, name, domain, city, website, reviews, is_claimed, phone_valid, category, employees_est, enrich_attempts";

/**
 * Reclama hasta `limit` empresas pendientes pasándolas a "running" de forma
 * atómica (UPDATE … WHERE enrich_status='pending'): si dos corridas del
 * cron se solapan, cada empresa la enriquece (y la paga) una sola.
 */
export async function claimPendingCompanies(admin: SupabaseClient, accountId: string, limit: number) {
  const { data: candidates, error } = await admin
    .from("companies")
    .select("id")
    .eq("account_id", accountId)
    .eq("enrich_status", "pending")
    .order("created_at", { ascending: true })
    .limit(limit);
  if (error) throw error;
  const ids = (candidates ?? []).map((r) => r.id as string);
  if (ids.length === 0) return [];
  const { data, error: e2 } = await admin
    .from("companies")
    .update({ enrich_status: "running" })
    .in("id", ids)
    .eq("enrich_status", "pending")
    .select(PENDING_COLUMNS);
  if (e2) throw e2;
  return (data ?? []) as PendingCompany[];
}

const STATUS_RANK: Record<VerifyStatus, number> = { valid: 3, risky: 2, unknown: 1, invalid: 0 };

/** El mejor correo para mostrar: verificado > riesgoso > sin verificar; rol antes que persona. */
export function pickBestEmail(emails: Pick<FoundEmail, "email" | "verifyStatus" | "kind">[]) {
  const sorted = [...emails].sort(
    (a, b) =>
      STATUS_RANK[b.verifyStatus] - STATUS_RANK[a.verifyStatus] ||
      (a.kind === "role" ? -1 : 1) - (b.kind === "role" ? -1 : 1),
  );
  const best = sorted[0];
  if (!best) return { email: null, status: "none" as const };
  return { email: best.email, status: best.verifyStatus };
}

/** Persiste el resultado del enriquecimiento: correos, parche, prioridad y costos. */
export async function saveEnrichment(
  admin: SupabaseClient,
  company: PendingCompany,
  outcome: EnrichOutcome,
) {
  if (outcome.emails.length > 0) {
    const rows = outcome.emails.map((e) => ({
      account_id: company.account_id,
      company_id: company.id,
      email: e.email,
      kind: e.kind,
      verify_status: e.verifyStatus,
      source: e.source,
    }));
    // El índice único es sobre (company_id, lower(email)): no sirve de
    // onConflict para PostgREST. Insert en lote y, si choca, de a uno.
    const { error } = await admin.from("company_emails").insert(rows);
    if (error) {
      if (error.code !== "23505") throw error;
      for (const row of rows) {
        const { error: e2 } = await admin.from("company_emails").insert(row);
        if (e2 && e2.code !== "23505") throw e2;
      }
    }
  }

  // Todos los correos de la empresa (incluidos los de antes) para elegir el mejor.
  const { data: all, error: eAll } = await admin
    .from("company_emails").select("email, verify_status, kind").eq("company_id", company.id);
  if (eAll) throw eAll;
  const best = pickBestEmail(
    (all ?? []).map((r) => ({ email: r.email as string, verifyStatus: r.verify_status as VerifyStatus, kind: r.kind as "role" | "person" })),
  );

  const p = outcome.patch;
  const employees = p.employeesEst ?? company.employees_est;
  const update: Record<string, unknown> = {
    enrich_status: p.enrichStatus,
    enrich_attempts: p.enrichAttempts,
    best_email: best.email,
    best_email_status: best.status,
    priority: computePriority({
      hasValidEmail: best.status === "valid",
      hasAnyEmail: best.email != null && best.status !== "invalid",
      website: company.website,
      reviews: company.reviews,
      isClaimed: company.is_claimed,
      phoneValid: company.phone_valid,
      employeesEst: employees,
      category: company.category,
    }),
  };
  if (p.enrichStatus !== "pending") update.enriched_at = new Date().toISOString();
  if (p.employeesEst !== undefined) update.employees_est = p.employeesEst;
  if (p.employeesSource !== undefined) update.employees_source = p.employeesSource;
  if (p.linkedinUrl !== undefined) update.linkedin_url = p.linkedinUrl;
  if (p.industry !== undefined) update.industry = p.industry;
  if (p.domain !== undefined && !company.domain) update.domain = p.domain;

  const { error } = await admin.from("companies").update(update).eq("id", company.id);
  if (error) throw error;

  await recordTregCalls(
    admin,
    company.account_id,
    outcome.calls.map((c) => ({ ...c, companyId: company.id })),
  );
}
