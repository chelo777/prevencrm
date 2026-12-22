// ============================================================
// Conversions API para los leads de la LANDING (píxel web).
//
// Los leads de formularios instantáneos van al conjunto de datos de
// lead_capi_config con su lead_id de Meta. Los de la landing ("web:<uuid>")
// no tienen lead_id: Meta los reconoce por las cookies del píxel, la IP y el
// navegador de la visita, más correo y celular hasheados. Van al píxel
// configurado en Configuración → Sitio web y medición, con su propio token
// (META_LANDING_CAPI_ACCESS_TOKEN, NUNCA en la base).
//
// Dos momentos:
//   · al ingresar el pedido: "Lead" con event_id = requestId, el mismo que
//     manda el navegador → Meta los une y cuenta uno solo;
//   · al cambiar de etapa: lo envía reconcileCapiForAccount (capi.ts) con las
//     señales guardadas acá.
//
// COMPLIANCE: igual que capi.ts. Jamás respuestas del formulario. La página
// se manda sin query string.
// ============================================================

import { isIP } from "node:net";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadLandingConfig } from "@/lib/landing/store";
import {
  buildUserData,
  sendConversion,
  type CapiContact,
  type WebCapiTarget,
  type WebSignals,
} from "./capi";

export const WEB_LEAD_EVENT = "Lead";
const SEND_TIMEOUT_MS = 4000;

const FBP = /^fb\.\d\.\d{10,16}\.\d{1,20}$/;
const FBC = /^fb\.\d\.\d{10,16}\.[A-Za-z0-9_-]{1,500}$/;

/**
 * Señales de la visita. Todo es opcional y se valida estricto: lo que no
 * cumple el formato se descarta (nunca rechaza el pedido).
 */
export function parseWebSignals(
  body: unknown,
  headers: Headers,
  allowedOrigins: string[],
): WebSignals {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const str = (v: unknown, re: RegExp): string | null =>
    typeof v === "string" && re.test(v) ? v : null;

  let sourceUrl: string | null = null;
  if (typeof b.sourceUrl === "string" && b.sourceUrl.length <= 500) {
    try {
      const u = new URL(b.sourceUrl);
      // Sin query ni hash: ahí no viaja nada que Meta necesite (el clic va en fbc).
      if (allowedOrigins.includes(u.origin)) sourceUrl = `${u.origin}${u.pathname}`;
    } catch {
      /* se descarta */
    }
  }

  const ipRaw =
    headers.get("cf-connecting-ip")?.trim() ||
    headers.get("x-forwarded-for")?.split(",")[0].trim() ||
    "";
  const ua = headers.get("user-agent")?.trim().slice(0, 500) || null;

  return {
    fbp: str(b.fbp, FBP),
    fbc: str(b.fbc, FBC),
    clientIp: isIP(ipRaw) ? ipRaw : null,
    userAgent: ua,
    sourceUrl,
  };
}

/**
 * Píxel y token de la landing para una cuenta. null si falta el token, si
 * todavía no se guardó la configuración o si el píxel está apagado: en esos
 * casos no se envía nada (no se cae al píxel de fábrica).
 */
export async function landingCapiTarget(
  admin: SupabaseClient,
  accountId: string,
): Promise<WebCapiTarget | null> {
  const accessToken = process.env.META_LANDING_CAPI_ACCESS_TOKEN;
  if (!accessToken) return null;
  const stored = await loadLandingConfig(admin, accountId);
  if (!stored.saved || !stored.config.meta.enabled || !stored.config.meta.pixelId) return null;
  return { datasetId: stored.config.meta.pixelId, accessToken };
}

export type WebLeadOutcome = "sent" | "failed" | "duplicate" | "not_configured";

/**
 * Guarda las señales de la visita y le informa a Meta el pedido de cotización.
 * Idempotente: lead_capi_events tiene UNIQUE(lead_id, event_name), así que un
 * reintento del mismo pedido no vuelve a enviar.
 */
export async function sendWebLead(
  admin: SupabaseClient,
  input: {
    accountId: string;
    leadId: string;
    /** UUID del pedido: el mismo eventID que usa el píxel del navegador. */
    requestId: string;
    contact: CapiContact;
    signals: WebSignals;
  },
): Promise<WebLeadOutcome> {
  const { accountId, leadId, signals } = input;

  // Las señales se guardan siempre: las usan después los eventos de etapa.
  await admin.from("lead_web_signals").upsert(
    {
      lead_id: leadId,
      account_id: accountId,
      fbp: signals.fbp,
      fbc: signals.fbc,
      client_ip: signals.clientIp,
      user_agent: signals.userAgent,
      source_url: signals.sourceUrl,
    },
    { onConflict: "lead_id", ignoreDuplicates: true },
  );

  const target = await landingCapiTarget(admin, accountId);
  if (!target) return "not_configured";

  const { error: claimErr } = await admin.from("lead_capi_events").insert({
    account_id: accountId,
    lead_id: leadId,
    event_name: WEB_LEAD_EVENT,
    event_id: input.requestId,
    status: "pending",
  });
  if (claimErr) return "duplicate";

  let ok = false;
  let body: unknown = null;
  try {
    const result = await sendConversion({
      datasetId: target.datasetId,
      accessToken: target.accessToken,
      eventName: WEB_LEAD_EVENT,
      eventId: input.requestId,
      eventTimeSec: Math.floor(Date.now() / 1000),
      userData: buildUserData({ ...input.contact, country: "ar" }),
      web: { ...signals, origin: "website" },
      timeoutMs: SEND_TIMEOUT_MS,
    });
    ok = result.ok;
    body = result.body;
  } catch (err) {
    body = { error: err instanceof Error ? err.message : "error" };
  }

  await admin
    .from("lead_capi_events")
    .update({
      status: ok ? "sent" : "failed",
      sent_at: ok ? new Date().toISOString() : null,
      response: body as object,
      updated_at: new Date().toISOString(),
    })
    .eq("lead_id", leadId)
    .eq("event_name", WEB_LEAD_EVENT);

  return ok ? "sent" : "failed";
}
