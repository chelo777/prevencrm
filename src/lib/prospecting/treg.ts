// ============================================================
// Cliente de treg (treg.to) — puerto + adaptador HTTP.
//
// treg es el motor de búsqueda (Google Maps) y enriquecimiento de empresas.
// Se llama por HTTP con un token de equipo que vive SOLO en el entorno
// (TREG_TOKEN / TREG_ORG), nunca en la base.
//
// Verificado contra la cuenta real (2026-12-16):
//   POST https://treg.to/call/<endpoint>  body = parámetros directos (JSON)
//   headers: X-Treg-Token, X-Treg-Org, X-Treg-Route-Max-Cost (tope por llamada)
//   respuesta: X-Treg-Cost-Micro (micro-USD cobrados), X-Treg-Call-Id,
//   X-Treg-Served-By. Las llamadas "routed" (treg.*) devuelven {output, raw, _treg};
//   las directas (anymailfinder.*) devuelven el cuerpo del proveedor tal cual.
// ============================================================

export type TregErrorCode =
  | "no_balance"
  | "over_cap"
  | "bad_params"
  | "retryable"
  | "unauthorized"
  | "not_configured"
  | "unknown";

export type TregResult<T = unknown> =
  | { ok: true; data: T; costMicro: number; callId: string | null; servedBy: string | null }
  | { ok: false; status: number; code: TregErrorCode; message: string; costMicro: number };

export interface TregCallOptions {
  /** Tope de costo de ESTA llamada en US$ (X-Treg-Route-Max-Cost). */
  maxCostUsd?: number;
}

export interface TregClient {
  call<T = unknown>(
    endpoint: string,
    body: Record<string, unknown>,
    opts?: TregCallOptions,
  ): Promise<TregResult<T>>;
}

export const TREG_BASE_URL = "https://treg.to/call/";
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_COST_USD = 0.05;

/** Endpoints usados por el módulo (ids del catálogo de treg). */
export const TREG_ENDPOINTS = {
  maps: "treg.google.serp.maps",
  enrich: "treg.companies.enrich",
  emailsList: "anymailfinder.companies.emails.list",
  verify: "treg.people.email.verify",
} as const;

function toInt(v: string | null): number {
  const n = v == null ? NaN : Number.parseInt(v, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Traduce un status + cuerpo de error de treg a un código propio. */
export function classifyTregError(status: number, bodyText: string): TregErrorCode {
  const lower = bodyText.toLowerCase();
  if (status === 402) {
    if (lower.includes("route_max_cost")) return "over_cap";
    return "no_balance";
  }
  if (status === 401 || status === 403) {
    if (lower.includes("funds_required")) return "no_balance";
    return "unauthorized";
  }
  if (status === 400 || status === 422) return "bad_params";
  if (status === 408 || status === 429 || status >= 500) return "retryable";
  return "unknown";
}

function errorMessage(code: TregErrorCode, status: number): string {
  switch (code) {
    case "no_balance":
      return "treg no tiene saldo suficiente. Cargá saldo en treg.to.";
    case "over_cap":
      return "La llamada superaba el tope de costo por consulta.";
    case "bad_params":
      return "treg rechazó los parámetros de la consulta.";
    case "retryable":
      return `treg no respondió bien (HTTP ${status}). Se reintenta más tarde.`;
    case "unauthorized":
      return "El token de treg no es válido o no tiene permiso.";
    case "not_configured":
      return "Falta configurar TREG_TOKEN en el servidor.";
    default:
      return `Error inesperado de treg (HTTP ${status}).`;
  }
}

export interface HttpTregClientConfig {
  token: string | undefined;
  org?: string | undefined;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export function createHttpTregClient(config: HttpTregClientConfig): TregClient {
  const doFetch = config.fetchImpl ?? fetch;
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return {
    async call<T>(endpoint: string, body: Record<string, unknown>, opts: TregCallOptions = {}) {
      if (!config.token) {
        return {
          ok: false as const,
          status: 0,
          code: "not_configured" as const,
          message: errorMessage("not_configured", 0),
          costMicro: 0,
        };
      }
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "X-Treg-Token": config.token,
        "X-Treg-Route-Max-Cost": String(opts.maxCostUsd ?? DEFAULT_MAX_COST_USD),
      };
      if (config.org) headers["X-Treg-Org"] = config.org;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let res: Response;
      try {
        res = await doFetch(TREG_BASE_URL + encodeURIComponent(endpoint), {
          method: "POST",
          headers,
          body: JSON.stringify(body),
          signal: controller.signal,
        });
      } catch {
        return {
          ok: false as const,
          status: 0,
          code: "retryable" as const,
          message: "No se pudo conectar con treg (timeout o red).",
          costMicro: 0,
        };
      } finally {
        clearTimeout(timer);
      }

      const costMicro = toInt(res.headers.get("x-treg-cost-micro"));
      const text = await res.text().catch(() => "");

      if (!res.ok) {
        const code = classifyTregError(res.status, text);
        return { ok: false as const, status: res.status, code, message: errorMessage(code, res.status), costMicro };
      }

      let data: T;
      try {
        data = JSON.parse(text) as T;
      } catch {
        return {
          ok: false as const,
          status: res.status,
          code: "unknown" as const,
          message: "treg devolvió una respuesta que no es JSON.",
          costMicro,
        };
      }
      return {
        ok: true as const,
        data,
        costMicro,
        callId: res.headers.get("x-treg-call-id"),
        servedBy: res.headers.get("x-treg-served-by"),
      };
    },
  };
}

/** Cliente del servidor a partir del entorno. */
export function tregFromEnv(): TregClient {
  return createHttpTregClient({ token: process.env.TREG_TOKEN, org: process.env.TREG_ORG });
}
