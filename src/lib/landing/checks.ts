// Comprobaciones desde el servidor: ¿la web responde?, ¿los IDs existen?
//
// No reemplazan a la prueba en vivo (que mira un navegador real): acá se
// detecta lo que se puede saber sin navegador, sobre todo IDs mal copiados.
// `fetch` se inyecta para poder testear sin red.

import type { LandingConfig, LandingTool } from "./config";

/** info = dato cierto pero no verificable desde el servidor. */
export type CheckStatus = "ok" | "info" | "warn" | "fail" | "off";

export interface CheckResult {
  id: "landing" | LandingTool;
  label: string;
  status: CheckStatus;
  detail: string;
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

const GRAPH_VERSION = "v21.0";
const TIMEOUT_MS = 8_000;

async function get(fetcher: Fetch, url: string): Promise<Response | null> {
  try {
    return await fetcher(url, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
  } catch {
    return null;
  }
}

async function checkLanding(fetcher: Fetch, origin: string): Promise<CheckResult> {
  const base = { id: "landing" as const, label: "Sitio web" };
  const res = await get(fetcher, `${origin}/`);
  if (!res) return { ...base, status: "fail", detail: `${origin} no respondió.` };
  if (!res.ok) return { ...base, status: "fail", detail: `${origin} respondió con error ${res.status}.` };
  const html = await res.text().catch(() => "");
  if (!html.includes('id="root"')) {
    return { ...base, status: "warn", detail: `${origin} respondió, pero no parece la landing.` };
  }
  return { ...base, status: "ok", detail: `${origin} responde bien.` };
}

/**
 * Tag Manager devuelve 404 cuando el contenedor no existe. Analytics y Ads NO:
 * Google sirve el mismo script para cualquier ID con formato válido, así que
 * desde afuera no se puede saber si existen (ver googleIdInfo).
 */
async function checkGtm(fetcher: Fetch, containerId: string): Promise<CheckResult> {
  const base = { id: "gtm" as const, label: "Google Tag Manager" };
  const res = await get(fetcher, `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(containerId)}`);
  if (!res) return { ...base, status: "warn", detail: `No pude consultar a Google por ${containerId}. Probá de nuevo.` };
  if (res.status === 404) {
    return { ...base, status: "fail", detail: `Google no reconoce ${containerId}. Revisá que esté bien copiado.` };
  }
  if (!res.ok) return { ...base, status: "warn", detail: `Google respondió ${res.status} al consultar ${containerId}.` };
  return { ...base, status: "ok", detail: `Google reconoce el contenedor ${containerId}.` };
}

function googleIdInfo(c: LandingConfig): CheckResult[] {
  const out: CheckResult[] = [];
  out.push(
    c.ga4.enabled
      ? {
          id: "ga4",
          label: "Google Analytics",
          status: "info",
          detail: `${c.ga4.measurementId} tiene formato válido. Google no deja confirmar desde afuera que exista: abrí la web y mirá que la visita aparezca en Analytics → Informes → Tiempo real.`,
        }
      : { id: "ga4", label: "Google Analytics", status: "off", detail: "Apagado." },
  );
  if (!c.googleAds.enabled) {
    out.push({ id: "googleAds", label: "Google Ads", status: "off", detail: "Apagado." });
  } else if (!c.googleAds.leadLabel) {
    out.push({
      id: "googleAds",
      label: "Google Ads",
      status: "warn",
      detail: `Falta la etiqueta de conversión del pedido de cotización: sin ella Google Ads no cuenta conversiones.`,
    });
  } else {
    out.push({
      id: "googleAds",
      label: "Google Ads",
      status: "info",
      detail: `${c.googleAds.conversionId} tiene formato válido. Google no deja confirmar desde afuera que exista: en Google Ads, la conversión pasa a "Registrando conversiones" después del primer pedido que llegue desde un anuncio.`,
    });
  }
  return out;
}

async function checkMeta(fetcher: Fetch, c: LandingConfig["meta"], token: string | null): Promise<CheckResult> {
  const base = { id: "meta" as const, label: "Píxel de Meta" };
  if (!c.enabled) return { ...base, status: "off", detail: "Apagado." };
  if (!token) {
    return {
      ...base,
      status: "warn",
      detail: `Píxel ${c.pixelId} con formato válido. Sin token de Meta en el CRM no puedo confirmar que exista: usá la prueba en vivo.`,
    };
  }
  const url = `https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(c.pixelId)}?fields=name,last_fired_time&access_token=${encodeURIComponent(token)}`;
  const res = await get(fetcher, url);
  if (!res) return { ...base, status: "warn", detail: "No pude consultar a Meta. Probá de nuevo." };
  const body = (await res.json().catch(() => null)) as
    | { name?: string; last_fired_time?: string; error?: unknown }
    | null;
  if (!res.ok || !body || body.error) {
    return {
      ...base,
      status: "warn",
      detail: `Meta no me dejó consultar el píxel ${c.pixelId}: o el ID está mal copiado, o el token del CRM no tiene acceso a ese píxel. La prueba en vivo lo confirma igual.`,
    };
  }
  const name = (body.name ?? "").slice(0, 80);
  if (!body.last_fired_time) {
    return { ...base, status: "warn", detail: `Píxel "${name}" encontrado, pero todavía no recibió ningún evento.` };
  }
  const when = new Date(body.last_fired_time).toLocaleString("es-AR", {
    timeZone: "America/Argentina/Buenos_Aires",
    dateStyle: "short",
    timeStyle: "short",
  });
  return { ...base, status: "ok", detail: `Píxel "${name}" encontrado. Último evento recibido: ${when}.` };
}

export async function runLandingChecks(
  config: LandingConfig,
  opts: { origin: string; metaToken: string | null; fetcher?: Fetch },
): Promise<CheckResult[]> {
  const fetcher = opts.fetcher ?? fetch;
  const [landing, meta, gtm] = await Promise.all([
    checkLanding(fetcher, opts.origin),
    checkMeta(fetcher, config.meta, opts.metaToken),
    config.gtm.enabled
      ? checkGtm(fetcher, config.gtm.containerId)
      : ({ id: "gtm", label: "Google Tag Manager", status: "off", detail: "Apagado." } as CheckResult),
  ]);
  return [landing, meta, ...googleIdInfo(config), gtm];
}
