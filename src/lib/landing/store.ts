// Lectura y escritura de landing_config con service role.
//
// La landing pide la configuración en cada visita: para no gastar tráfico de
// salida de Supabase (plan Free) se guarda en memoria un minuto y se invalida
// al guardar desde el panel.

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  DEFAULT_LANDING_CONFIG,
  normalizeLandingConfig,
  type LandingConfig,
  type LiveTestReport,
} from "./config";

const DEFAULT_ORIGINS =
  "https://asesoresprevencion.com.ar,https://www.asesoresprevencion.com.ar";

export function landingOrigins(): string[] {
  return (process.env.LANDING_ALLOWED_ORIGINS ?? DEFAULT_ORIGINS)
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
}

const CACHE_MS = 60_000;
let landingAccount: string | null = null;
let cached: { accountId: string; config: LandingConfig; at: number } | null = null;

export function invalidateLandingConfigCache(): void {
  cached = null;
}

/** Cuenta dueña de la landing: la de la fuente LANDING_LEAD_SOURCE_ID. */
export async function landingAccountId(admin: SupabaseClient): Promise<string | null> {
  const sourceId = process.env.LANDING_LEAD_SOURCE_ID;
  if (!sourceId) return null;
  if (landingAccount) return landingAccount;
  const { data, error } = await admin
    .from("lead_sources")
    .select("account_id")
    .eq("id", sourceId)
    .maybeSingle();
  if (error || !data) return null;
  landingAccount = data.account_id as string;
  return landingAccount;
}

export interface StoredLandingConfig {
  config: LandingConfig;
  saved: boolean;
  lastTest: LiveTestReport | null;
  lastTestAt: string | null;
  updatedAt: string | null;
}

export async function loadLandingConfig(
  admin: SupabaseClient,
  accountId: string,
): Promise<StoredLandingConfig> {
  const { data, error } = await admin
    .from("landing_config")
    .select("config, last_test, last_test_at, updated_at")
    .eq("account_id", accountId)
    .maybeSingle();
  if (error) throw error;
  if (!data) {
    return { config: DEFAULT_LANDING_CONFIG, saved: false, lastTest: null, lastTestAt: null, updatedAt: null };
  }
  return {
    config: normalizeLandingConfig(data.config),
    saved: true,
    lastTest: (data.last_test as LiveTestReport | null) ?? null,
    lastTestAt: (data.last_test_at as string | null) ?? null,
    updatedAt: (data.updated_at as string | null) ?? null,
  };
}

/**
 * Configuración que ve la landing. Nunca lanza: si la base falla (o la tabla
 * todavía no existe) devuelve la de siempre, así la medición no se corta.
 */
export async function loadPublicLandingConfig(
  admin: SupabaseClient,
  now = Date.now(),
): Promise<LandingConfig> {
  try {
    const accountId = await landingAccountId(admin);
    if (!accountId) return DEFAULT_LANDING_CONFIG;
    if (cached && cached.accountId === accountId && now - cached.at < CACHE_MS) return cached.config;
    const { config } = await loadLandingConfig(admin, accountId);
    cached = { accountId, config, at: now };
    return config;
  } catch (err) {
    console.error("[landing/config] no se pudo leer:", err instanceof Error ? err.message : "error");
    return cached?.config ?? DEFAULT_LANDING_CONFIG;
  }
}

export async function saveLandingConfig(
  admin: SupabaseClient,
  accountId: string,
  userId: string,
  config: LandingConfig,
): Promise<void> {
  const { error } = await admin.from("landing_config").upsert(
    { account_id: accountId, config, updated_at: new Date().toISOString(), updated_by: userId },
    { onConflict: "account_id" },
  );
  if (error) throw error;
  invalidateLandingConfigCache();
}

export async function saveLiveTest(
  admin: SupabaseClient,
  accountId: string,
  report: LiveTestReport,
): Promise<boolean> {
  // UPDATE (no upsert): solo hay prueba en vivo sobre una configuración guardada.
  const { data, error } = await admin
    .from("landing_config")
    .update({ last_test: report, last_test_at: new Date().toISOString() })
    .eq("account_id", accountId)
    .select("account_id");
  if (error) throw error;
  return (data ?? []).length > 0;
}

export const MISSING_LANDING_TABLE =
  "Falta aplicar la migración 060 (tabla landing_config) en la base de datos.";

/** PostgREST: PGRST205 = tabla fuera del esquema; 42P01 = relación inexistente. */
export function isMissingLandingTable(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  return code === "PGRST205" || code === "42P01";
}

export function __resetLandingStoreForTests(): void {
  landingAccount = null;
  cached = null;
}
