// Configuración de medición de la landing: forma, valores por defecto y
// validación. Sin dependencias: lo usan las rutas, el panel y los tests.
//
// Solo identificadores públicos. Los tokens van por variables de entorno.

export interface LandingConfig {
  meta: { enabled: boolean; pixelId: string; advancedMatching: boolean };
  ga4: { enabled: boolean; measurementId: string };
  googleAds: { enabled: boolean; conversionId: string; leadLabel: string; contactLabel: string };
  gtm: { enabled: boolean; containerId: string };
  events: { lead: boolean; contact: boolean; formStep: boolean };
}

export type LandingTool = "meta" | "ga4" | "googleAds" | "gtm";

/** Lo que la landing usaba antes del módulo: sin fila guardada no cambia nada. */
export const DEFAULT_LANDING_CONFIG: LandingConfig = {
  meta: { enabled: true, pixelId: "1210898697042040", advancedMatching: false },
  ga4: { enabled: false, measurementId: "" },
  googleAds: { enabled: false, conversionId: "", leadLabel: "", contactLabel: "" },
  gtm: { enabled: false, containerId: "" },
  events: { lead: true, contact: true, formStep: true },
};

export const ID_PATTERNS = {
  pixelId: /^\d{10,20}$/,
  measurementId: /^G-[A-Z0-9]{4,15}$/,
  conversionId: /^AW-\d{6,15}$/,
  containerId: /^GTM-[A-Z0-9]{4,12}$/,
  label: /^[A-Za-z0-9_-]{4,40}$/,
} as const;

export type ConfigResult =
  | { ok: true; config: LandingConfig }
  | { ok: false; field: string; message: string };

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const str = (v: unknown): string => (typeof v === "string" ? v.trim().slice(0, 60) : "");
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === "boolean" ? v : fallback);

/**
 * Lee una configuración guardada sin validar formatos: lo que falte toma el
 * valor por defecto. Para leer de la base (una fila vieja no debe romper).
 */
export function normalizeLandingConfig(raw: unknown): LandingConfig {
  const d = DEFAULT_LANDING_CONFIG;
  const r = obj(raw);
  const meta = obj(r.meta);
  const ga4 = obj(r.ga4);
  const ads = obj(r.googleAds);
  const gtm = obj(r.gtm);
  const ev = obj(r.events);
  return {
    meta: {
      enabled: bool(meta.enabled, d.meta.enabled),
      pixelId: typeof meta.pixelId === "string" ? str(meta.pixelId) : d.meta.pixelId,
      advancedMatching: bool(meta.advancedMatching, d.meta.advancedMatching),
    },
    ga4: {
      enabled: bool(ga4.enabled, false),
      measurementId: str(ga4.measurementId).toUpperCase(),
    },
    googleAds: {
      enabled: bool(ads.enabled, false),
      conversionId: str(ads.conversionId).toUpperCase(),
      leadLabel: str(ads.leadLabel),
      contactLabel: str(ads.contactLabel),
    },
    gtm: { enabled: bool(gtm.enabled, false), containerId: str(gtm.containerId).toUpperCase() },
    events: {
      lead: bool(ev.lead, d.events.lead),
      contact: bool(ev.contact, d.events.contact),
      formStep: bool(ev.formStep, d.events.formStep),
    },
  };
}

/**
 * Valida lo que manda el panel. Una herramienta activada exige su ID; apagada
 * puede quedar vacía. Lo que esté cargado siempre debe tener formato válido
 * (no se guarda basura que después llegue a la landing).
 */
export function parseLandingConfig(raw: unknown): ConfigResult {
  const c = normalizeLandingConfig(raw);
  const check = (
    field: string,
    value: string,
    required: boolean,
    pattern: RegExp,
    message: string,
  ): ConfigResult | null => {
    if (!value) return required ? { ok: false, field, message } : null;
    return pattern.test(value) ? null : { ok: false, field, message };
  };
  const labelMsg = "La etiqueta de conversión es el texto que va después de la barra en AW-123/AbCdEf.";

  const errors = [
    check("meta.pixelId", c.meta.pixelId, c.meta.enabled, ID_PATTERNS.pixelId,
      "El ID del píxel de Meta son solo números (por ejemplo 1210898697042040)."),
    check("ga4.measurementId", c.ga4.measurementId, c.ga4.enabled, ID_PATTERNS.measurementId,
      "El ID de medición de Google Analytics empieza con G- (por ejemplo G-AB12CD34EF)."),
    check("googleAds.conversionId", c.googleAds.conversionId, c.googleAds.enabled, ID_PATTERNS.conversionId,
      "El ID de Google Ads empieza con AW- seguido de números (por ejemplo AW-123456789)."),
    check("googleAds.leadLabel", c.googleAds.leadLabel, false, ID_PATTERNS.label, labelMsg),
    check("googleAds.contactLabel", c.googleAds.contactLabel, false, ID_PATTERNS.label, labelMsg),
    check("gtm.containerId", c.gtm.containerId, c.gtm.enabled, ID_PATTERNS.containerId,
      "El ID de Tag Manager empieza con GTM- (por ejemplo GTM-AB12CD3)."),
  ];
  const first = errors.find((e) => e !== null);
  return first ?? { ok: true, config: c };
}

/** Lo que recibe la landing: solo lo activo. Una herramienta apagada va en null. */
export interface PublicLandingConfig {
  meta: { pixelId: string; advancedMatching: boolean } | null;
  ga4: { measurementId: string } | null;
  googleAds: { conversionId: string; leadLabel: string; contactLabel: string } | null;
  gtm: { containerId: string } | null;
  events: LandingConfig["events"];
}

export function toPublicConfig(c: LandingConfig): PublicLandingConfig {
  return {
    meta: c.meta.enabled && c.meta.pixelId
      ? { pixelId: c.meta.pixelId, advancedMatching: c.meta.advancedMatching }
      : null,
    ga4: c.ga4.enabled && c.ga4.measurementId ? { measurementId: c.ga4.measurementId } : null,
    googleAds: c.googleAds.enabled && c.googleAds.conversionId
      ? {
          conversionId: c.googleAds.conversionId,
          leadLabel: c.googleAds.leadLabel,
          contactLabel: c.googleAds.contactLabel,
        }
      : null,
    gtm: c.gtm.enabled && c.gtm.containerId ? { containerId: c.gtm.containerId } : null,
    events: c.events,
  };
}

// ------------------------------------------------------------
// Prueba en vivo: lo que la landing informa desde un navegador real.
// ------------------------------------------------------------
export interface ToolReport {
  /** El script de la herramienta terminó de cargar. */
  loaded: boolean;
  /** La herramienta quedó inicializada con el ID esperado. */
  ready: boolean;
}

export interface LiveTestReport {
  /** De dónde sacó la configuración: crm (recién leída), cache o default. */
  source: "crm" | "cache" | "default";
  tools: Partial<Record<LandingTool, ToolReport>>;
  /** Eventos que la landing alcanzó a disparar durante la prueba. */
  events: string[];
}

const SOURCES = ["crm", "cache", "default"] as const;
export const LANDING_TOOLS: LandingTool[] = ["meta", "ga4", "googleAds", "gtm"];

/** Valida el informe que manda la landing. Es entrada pública: nada se confía. */
export function parseLiveTestReport(raw: unknown): LiveTestReport | null {
  const r = obj(raw);
  if (!SOURCES.includes(r.source as (typeof SOURCES)[number])) return null;
  const toolsIn = obj(r.tools);
  const tools: LiveTestReport["tools"] = {};
  for (const t of LANDING_TOOLS) {
    if (!(t in toolsIn)) continue;
    const v = obj(toolsIn[t]);
    if (typeof v.loaded !== "boolean" || typeof v.ready !== "boolean") return null;
    tools[t] = { loaded: v.loaded, ready: v.ready };
  }
  const events = Array.isArray(r.events)
    ? r.events.filter((e): e is string => typeof e === "string" && /^[A-Za-z0-9_ ]{1,40}$/.test(e)).slice(0, 20)
    : [];
  return { source: r.source as LiveTestReport["source"], tools, events };
}
