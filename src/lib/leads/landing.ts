// ============================================================
// Adaptador de la landing: pedido de cotización -> NormalizedLead.
//
// Las preguntas, opciones y condiciones copian el cotizador oficial
// (cotizador.prevencionsalud.com.ar), y los nombres de los campos son
// los mismos que ese cotizador arma en el detalle del lead.
// Función pura: no toca la base.
// ============================================================

import { normalizeArgentinePhone } from "./phone";
import type { NormalizedLead } from "./types";

export const WORK_TYPES: Record<string, string> = {
  "1": "Autónomo / Particular",
  "2": "Relación de dependencia",
  "3": "Monotributista",
};
const MONOTRIBUTE = /^[A-K]$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export type LandingParse =
  | { ok: true; lead: NormalizedLead }
  | { ok: false; field: string };

class Invalid extends Error {
  constructor(readonly field: string) {
    super(field);
  }
}

export function parseLandingLead(body: unknown, now = new Date()): LandingParse {
  try {
    return { ok: true, lead: parse(body, now) };
  } catch (err) {
    if (err instanceof Invalid) return { ok: false, field: err.field };
    throw err;
  }
}

function parse(body: unknown, now: Date): NormalizedLead {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Invalid("body");
  const b = body as Record<string, unknown>;

  const text = (key: string, max: number): string => {
    const v = b[key];
    const s = typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
    if (!s || s.length > max) throw new Invalid(key);
    return s;
  };
  const matching = (key: string, re: RegExp, max: number): string => {
    const s = text(key, max);
    if (!re.test(s)) throw new Invalid(key);
    return s;
  };
  const int = (key: string, min: number, max: number): string => {
    const s = matching(key, /^\d+$/, 3);
    const n = Number(s);
    if (n < min || n > max) throw new Invalid(key);
    return String(n);
  };
  const optional = (key: string): string | null => {
    const v = b[key];
    return typeof v === "string" && v.trim() ? v.trim().slice(0, 200) : null;
  };

  const requestId = matching("requestId", UUID, 36).toLowerCase();
  const name = text("nombre", 120);
  const email = matching("email", EMAIL, 200).toLowerCase();
  const area = matching("telephoneArea", /^[1-9]\d{1,3}$/, 4);
  const number = matching("telephoneNumber", /^\d{6,8}$/, 8);
  // Celular argentino: área + número suman siempre 10 dígitos.
  if (area.length + number.length !== 10) throw new Invalid("telephoneNumber");
  const phone = normalizeArgentinePhone(`+549${area}${number}`);

  const fields: Record<string, string> = {};

  const workType = matching("workTypeId", /^[123]$/, 1);
  fields["Situación Laboral"] = WORK_TYPES[workType];
  if (workType === "2") fields["Sueldo bruto del titular"] = text("titularWageRange", 60);
  if (workType === "3") {
    fields["Categoría de monotributo"] = matching("titularCategory", MONOTRIBUTE, 1);
  }

  const zip = matching("codigoPostal", /^([A-Za-z]?\d{4}([A-Za-z]{3})?)$/, 8).toUpperCase();
  const city = text("localidad", 80);
  const province = text("provincia", 60);
  fields["Localidad"] = `(${zip}) ${city} (${province})`;
  fields["Ciudad"] = city;
  fields["Código Postal"] = zip;
  fields["Edad"] = int("titularAge", 18, 99);

  const spouse = b.includeSpouse === true;
  const children = b.includeChildren === true;
  fields["¿A quiénes querés incluir en el plan?"] =
    spouse && children
      ? "Cónyuge, Concubino/a y Hijos"
      : spouse
        ? "Cónyuge, Concubino/a"
        : children
          ? "Hijos"
          : "Solo titular";

  if (spouse) {
    fields["Edad Cónyuge"] = int("spouseAge", 18, 99);
    // Un autónomo no deriva aportes: el cotizador no ofrece unificar.
    const unifies = workType !== "1" && b.contributionUnification === true;
    if (workType !== "1") fields["¿Unifica aportes?"] = unifies ? "Sí" : "No";
    if (unifies) {
      const spouseWork = matching("workTypeIdSpouse", /^[23]$/, 1);
      fields["Situación laboral Cónyuge"] = WORK_TYPES[spouseWork];
      if (spouseWork === "2") {
        fields["Sueldo bruto del cónyuge"] = text("spouseWageRange", 60);
      } else {
        fields["Categoría de monotributo cónyuge"] = matching("spouseCategory", MONOTRIBUTE, 1);
      }
    }
  }
  if (children) fields["Hijos"] = int("childrenCount", 1, 15);

  const campaign = optional("utmCampaign");
  return {
    // "web:" no es numérico: CAPI nunca lo manda como lead_id de Meta.
    metaLeadId: `web:${requestId}`,
    name,
    phoneRaw: `0${area} 15${number}`,
    phoneE164: phone.e164,
    phoneValid: phone.valid,
    email,
    attribution: {
      platform: "web",
      isOrganic: campaign === null,
      campaignId: null,
      campaignName: campaign,
      adsetId: null,
      adsetName: null,
      adId: null,
      adName: optional("utmContent"),
      formId: null,
      formName: "Landing asesoresprevencion.com.ar",
    },
    leadCreatedTime: now.toISOString(),
    customFields: fields,
    comments: null,
    statusRaw: null,
    raw: { ...fields, utm_source: optional("utmSource") ?? "" },
  };
}
