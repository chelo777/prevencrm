// ============================================================
// Tope de gasto diario en treg (por cuenta). Búsqueda y enriquecimiento
// comparten el mismo tope. El "día" es el de Argentina, no UTC.
// ============================================================

export const DEFAULT_DAILY_CAP_USD = 2;

export function dailyCapUsd(env: string | undefined = process.env.PROSPECTING_DAILY_CAP_USD): number {
  const n = env == null ? NaN : Number(env);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_DAILY_CAP_USD;
}

export function usdToMicro(usd: number): number {
  return Math.round(usd * 1_000_000);
}

export function microToUsd(micro: number): number {
  return micro / 1_000_000;
}

/** ¿Hay margen para una llamada que puede costar hasta `estimateMicro`? */
export function canSpend(spentMicro: number, capUsd: number, estimateMicro = 0): boolean {
  return spentMicro + estimateMicro <= usdToMicro(capUsd);
}

/** Inicio del día actual en Argentina (UTC-3, sin horario de verano) como ISO UTC. */
export function startOfArgentinaDayIso(now: Date = new Date()): string {
  const AR_OFFSET_MS = 3 * 3600_000;
  const local = new Date(now.getTime() - AR_OFFSET_MS);
  const startLocal = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  return new Date(startLocal + AR_OFFSET_MS).toISOString();
}
