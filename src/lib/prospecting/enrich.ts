// ============================================================
// Enriquecimiento de una empresa con treg — lógica pura salvo el cliente.
//
//   1. treg.companies.enrich con {domain, name} (con el nombre aparecen más
//      proveedores: en la prueba real recién así vino "11 to 50" empleados).
//   2. Si no salió ningún correo y hay dominio: anymailfinder (genéricos,
//      solo cobra si encuentra).
//   3. treg.people.email.verify por cada correo nuevo (máx. MAX_VERIFY).
//
// No escribe en la base: devuelve el parche, los correos y las llamadas
// hechas (con su costo) para que el repositorio lo persista.
// ============================================================

import { safeHttpUrl } from "./maps";
import { TREG_ENDPOINTS, type TregClient, type TregErrorCode } from "./treg";

export const MAX_VERIFY = 3;
export const MAX_ENRICH_ATTEMPTS = 3;

export type VerifyStatus = "unknown" | "valid" | "invalid" | "risky";

export interface EnrichInput {
  name: string;
  domain: string | null;
  city: string | null;
  enrichAttempts: number;
  /** Correos que la empresa ya tiene (no se vuelven a verificar). */
  knownEmails: string[];
}

export interface FoundEmail {
  email: string;
  kind: "role" | "person";
  source: string;
  verifyStatus: VerifyStatus;
}

export interface TregCallRecord {
  endpoint: string;
  costMicro: number;
  callId: string | null;
  ok: boolean;
}

export interface EnrichPatch {
  enrichStatus: "pending" | "done" | "failed";
  enrichAttempts: number;
  employeesEst?: number | null;
  employeesSource?: string | null;
  linkedinUrl?: string | null;
  industry?: string | null;
  domain?: string | null;
}

export interface EnrichOutcome {
  patch: EnrichPatch;
  emails: FoundEmail[];
  calls: TregCallRecord[];
  /** Si treg dijo que no hay saldo: el cron debe frenar la corrida. */
  stopReason: TregErrorCode | null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Prefijos de casillas "de rol" (no de una persona). */
const ROLE_PREFIXES = [
  "info", "contacto", "contact", "administracion", "admin", "rrhh", "recursoshumanos",
  "personal", "ventas", "comercial", "hola", "consultas", "estudio", "oficina", "secretaria",
  "gerencia", "atencion", "office", "mail", "correo", "recepcion", "facturacion",
];

export function emailKind(email: string): "role" | "person" {
  const local = email.split("@")[0]?.toLowerCase().replace(/[^a-z]/g, "") ?? "";
  return ROLE_PREFIXES.some((p) => local === p || local.startsWith(p)) ? "role" : "person";
}

export function cleanEmail(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const e = v.trim().toLowerCase().replace(/^mailto:/, "");
  return EMAIL_RE.test(e) ? e : null;
}

/**
 * "11 to 50" / "11-50" / "51 - 200" / "1,001-5,000" / "10001+" / "25" → número
 * representativo (punto medio del rango). null si no se entiende.
 */
export function parseEmployees(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v) && v > 0) return Math.round(v);
  if (typeof v !== "string") return null;
  const nums = v.replace(/[.,](?=\d{3})/g, "").match(/\d+/g)?.map(Number) ?? [];
  if (nums.length === 0) return null;
  if (nums.length === 1) return nums[0] > 0 ? nums[0] : null;
  const [a, b] = nums;
  if (!(a >= 0 && b >= a)) return null;
  return Math.round((a + b) / 2);
}

function verifyStatusFrom(output: Record<string, unknown> | null): VerifyStatus {
  if (!output) return "unknown";
  const status = typeof output.status === "string" ? output.status.toLowerCase() : "";
  if (output.valid === true || status === "valid" || status === "deliverable") return "valid";
  if (status.includes("risk") || status.includes("catch") || status === "accept_all" || status === "unknown") {
    return status === "unknown" ? "unknown" : "risky";
  }
  if (output.valid === false || status === "invalid" || status === "undeliverable") return "invalid";
  return "unknown";
}

function asObj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function emailsFrom(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const item of v) {
    const e = cleanEmail(typeof item === "string" ? item : asObj(item)?.email);
    if (e) out.push(e);
  }
  return out;
}

export async function enrichCompany(input: EnrichInput, treg: TregClient): Promise<EnrichOutcome> {
  const calls: TregCallRecord[] = [];
  const attempts = input.enrichAttempts + 1;
  const patch: EnrichPatch = { enrichStatus: "done", enrichAttempts: attempts };
  const candidates = new Map<string, string>(); // email → fuente
  const known = new Set(input.knownEmails.map((e) => e.toLowerCase()));

  const STOP_CODES: TregErrorCode[] = ["no_balance", "unauthorized", "not_configured"];
  const failOrRetry = (code: TregErrorCode): EnrichOutcome => {
    // Falta de saldo / token: no es culpa de la empresa. Vuelve a la cola sin
    // gastar un intento y la corrida se frena.
    if (STOP_CODES.includes(code)) {
      return { patch: { enrichStatus: "pending", enrichAttempts: input.enrichAttempts }, emails: [], calls, stopReason: code };
    }
    return {
    patch: {
      enrichStatus: code === "retryable" && attempts < MAX_ENRICH_ATTEMPTS ? "pending" : "failed",
      enrichAttempts: attempts,
    },
    emails: [],
    calls,
    stopReason: null,
    };
  };

  // 1) Datos de empresa.
  const enrichBody: Record<string, unknown> = { name: input.name };
  if (input.domain) enrichBody.domain = input.domain;
  const enr = await treg.call<{ output?: Record<string, unknown> }>(TREG_ENDPOINTS.enrich, enrichBody, {
    maxCostUsd: 0.02,
  });
  calls.push({ endpoint: TREG_ENDPOINTS.enrich, costMicro: enr.costMicro, callId: enr.ok ? enr.callId : null, ok: enr.ok });

  if (!enr.ok) {
    // Sin saldo / sin permiso: no tiene sentido seguir con esta empresa.
    if (enr.code !== "bad_params") return failOrRetry(enr.code);
  } else {
    const out = asObj(enr.data?.output);
    if (out) {
      const empText = typeof out.employees === "string" ? out.employees : typeof out.employees === "number" ? String(out.employees) : null;
      const emp = parseEmployees(out.employees);
      if (emp != null) {
        patch.employeesEst = emp;
        patch.employeesSource = empText;
      }
      const li = safeHttpUrl(out.linkedin_url);
      if (li) patch.linkedinUrl = li;
      if (typeof out.industry === "string" && out.industry) patch.industry = out.industry;
      if (!input.domain && typeof out.domain === "string" && out.domain.includes(".")) {
        patch.domain = out.domain.toLowerCase().replace(/^www\./, "");
      }
      for (const e of emailsFrom(out.emails)) candidates.set(e, "treg.enrich");
    }
  }

  const domain = input.domain ?? patch.domain ?? null;

  // 2) Correos genéricos del dominio si todavía no hay ninguno.
  if (candidates.size === 0 && known.size === 0 && domain) {
    const list = await treg.call<Record<string, unknown>>(
      TREG_ENDPOINTS.emailsList,
      { domain, email_type: "generic" },
      { maxCostUsd: 0.03 },
    );
    calls.push({ endpoint: TREG_ENDPOINTS.emailsList, costMicro: list.costMicro, callId: list.ok ? list.callId : null, ok: list.ok });
    if (list.ok) {
      const d = asObj(list.data);
      const valid = emailsFrom(d?.valid_emails);
      for (const e of [...valid, ...emailsFrom(d?.emails)]) {
        if (!candidates.has(e)) candidates.set(e, "anymailfinder");
      }
    } else if (list.code === "no_balance" || list.code === "unauthorized") {
      return failOrRetry(list.code);
    }
  }

  // 3) Verificación de los correos nuevos.
  const emails: FoundEmail[] = [];
  const fresh = [...candidates.entries()].filter(([e]) => !known.has(e));
  for (const [email, source] of fresh) {
    const shouldVerify = emails.length < MAX_VERIFY;
    let verifyStatus: VerifyStatus = "unknown";
    if (shouldVerify) {
      const v = await treg.call<{ output?: Record<string, unknown> }>(TREG_ENDPOINTS.verify, { email }, { maxCostUsd: 0.01 });
      calls.push({ endpoint: TREG_ENDPOINTS.verify, costMicro: v.costMicro, callId: v.ok ? v.callId : null, ok: v.ok });
      if (v.ok) verifyStatus = verifyStatusFrom(asObj(v.data?.output));
    }
    emails.push({ email, kind: emailKind(email), source, verifyStatus });
  }

  return { patch, emails, calls, stopReason: null };
}
