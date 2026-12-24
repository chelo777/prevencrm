// ============================================================
// Filtro de la bandeja /empresas — definición ÚNICA y pura.
// Mismo patrón que src/lib/leads/lead-filter.ts: lo usan la página (para
// listar) y el export CSV / acciones masivas (para operar), y el servidor lo
// acota por rol antes de tocar la base (segunda puerta; la RLS es el muro).
//
// URL: ?etapa=&q=&rubro=&ciudad=&emp=&correo=&wa=&asesor=&seguir=&secuencia=&seq=
// ============================================================

import type { AccountRole } from "@/lib/auth/roles";
import { isCompanyStage, type CompanyStage } from "./stages";

/** Estado de la secuencia de correos (columna companies.outreach_status, migración 059). */
export const OUTREACH_FILTERS = {
  en_curso: { label: "En curso", statuses: ["active", "sending"] },
  respondio: { label: "Respondió", statuses: ["replied"] },
  sin_respuesta: { label: "Terminó sin respuesta", statuses: ["finished"] },
  rebote_baja: { label: "Rebotó o pidió la baja", statuses: ["bounced", "unsubscribed"] },
  detenida: { label: "Detenida", statuses: ["stopped", "failed"] },
  ninguna: { label: "Sin secuencia", statuses: [] as string[] },
} as const;
export type OutreachFilterKey = keyof typeof OUTREACH_FILTERS;
function isOutreachFilter(v: unknown): v is OutreachFilterKey {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(OUTREACH_FILTERS, v);
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface CompanyFilter {
  stage: CompanyStage | null;
  /** Texto libre sobre el nombre. */
  q: string | null;
  category: string | null;
  city: string | null;
  /** Mínimo de empleados estimados (10 o 50). */
  minEmployees: number | null;
  /** Solo con correo verificado. */
  withValidEmail: boolean;
  /** Solo con WhatsApp público. */
  whatsappPublic: boolean;
  /** user_id del asesor, o "none" para las sin asignar. */
  assignedTo: string | null;
  /** Solo las que tienen seguimiento vencido o para hoy. */
  dueToday: boolean;
  /** Estado de la secuencia de correos. */
  outreach: OutreachFilterKey | null;
  /** Una secuencia puntual. */
  sequenceId: string | null;
}

type RawParams = Record<string, string | string[] | undefined>;

function str(v: string | string[] | undefined, max = 80): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim().slice(0, max);
  return t ? t : null;
}

/** Saca los comodines de PostgREST/LIKE para que el texto se busque literal. */
export function escapeLike(v: string): string {
  return v.replace(/[\\%_,()*]/g, " ").trim();
}

export function parseCompanyFilter(params: RawParams): CompanyFilter {
  const etapa = str(params.etapa);
  const emp = Number(str(params.emp));
  return {
    stage: isCompanyStage(etapa) ? etapa : null,
    q: str(params.q),
    category: str(params.rubro),
    city: str(params.ciudad),
    minEmployees: emp === 10 || emp === 50 ? emp : null,
    withValidEmail: str(params.correo) === "1",
    whatsappPublic: str(params.wa) === "1",
    assignedTo: str(params.asesor, 40),
    dueToday: str(params.seguir) === "hoy",
    outreach: isOutreachFilter(str(params.secuencia)) ? (str(params.secuencia) as OutreachFilterKey) : null,
    sequenceId: UUID.test(str(params.seq, 40) ?? "") ? (str(params.seq, 40) as string) : null,
  };
}

/** Un agent opera solo sobre lo suyo, pida lo que pida la URL. Idempotente. */
export function scopeCompanyFilterToRole(
  filter: CompanyFilter,
  role: AccountRole,
  userId: string,
): CompanyFilter {
  if (role === "admin" || role === "owner") return filter;
  return { ...filter, assignedTo: userId };
}

export function hasActiveCompanyFilters(f: CompanyFilter): boolean {
  return Boolean(
    f.stage || f.q || f.category || f.city || f.minEmployees || f.withValidEmail ||
      f.whatsappPublic || f.assignedTo || f.dueToday || f.outreach || f.sequenceId,
  );
}

/** Fin del día de hoy en Argentina, como ISO UTC (para "seguir hoy"). */
export function endOfArgentinaDayIso(now: Date = new Date()): string {
  const AR_OFFSET_MS = 3 * 3600_000;
  const local = new Date(now.getTime() - AR_OFFSET_MS);
  const endLocal = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + 1);
  return new Date(endLocal + AR_OFFSET_MS - 1).toISOString();
}

export function applyCompanyFilter<
  Q extends {
    eq(col: string, val: unknown): Q;
    is(col: string, val: unknown): Q;
    gte(col: string, val: unknown): Q;
    lte(col: string, val: unknown): Q;
    ilike(col: string, pattern: string): Q;
    not(col: string, op: string, val: unknown): Q;
    in(col: string, vals: readonly unknown[]): Q;
  },
>(query: Q, f: CompanyFilter, now: Date = new Date()): Q {
  let q = query;
  if (f.stage) q = q.eq("stage", f.stage);
  if (f.q) {
    const t = escapeLike(f.q);
    if (t) q = q.ilike("name", `%${t}%`);
  }
  if (f.category) {
    const t = escapeLike(f.category);
    if (t) q = q.ilike("category", `%${t}%`);
  }
  if (f.city) {
    const t = escapeLike(f.city);
    if (t) q = q.ilike("city", `%${t}%`);
  }
  if (f.minEmployees) q = q.gte("employees_est", f.minEmployees);
  if (f.withValidEmail) q = q.eq("best_email_status", "valid");
  if (f.whatsappPublic) q = q.eq("whatsapp_public", true);
  if (f.assignedTo === "none") q = q.is("assigned_agent_id", null);
  else if (f.assignedTo) q = q.eq("assigned_agent_id", f.assignedTo);
  if (f.dueToday) {
    q = q.not("next_followup_at", "is", null);
    q = q.lte("next_followup_at", endOfArgentinaDayIso(now));
  }
  if (f.outreach === "ninguna") q = q.is("outreach_status", null);
  else if (f.outreach) q = q.in("outreach_status", OUTREACH_FILTERS[f.outreach].statuses);
  if (f.sequenceId) q = q.eq("outreach_sequence_id", f.sequenceId);
  return q;
}

/** Orden de la lista (?orden=). Lista cerrada: la columna nunca sale de la URL. */
export const COMPANY_SORTS = {
  prioridad: { label: "Mayor prioridad", column: "priority", ascending: false },
  seguimiento: { label: "Seguimiento más próximo", column: "next_followup_at", ascending: true },
  empleados: { label: "Más empleados", column: "employees_est", ascending: false },
  recientes: { label: "Más recientes", column: "created_at", ascending: false },
  nombre: { label: "Nombre (A-Z)", column: "name", ascending: true },
} as const;
export type CompanySort = keyof typeof COMPANY_SORTS;

export function parseCompanySort(v: unknown): CompanySort {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(COMPANY_SORTS, v) ? (v as CompanySort) : "prioridad";
}
