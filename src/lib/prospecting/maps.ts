// ============================================================
// Resultado de Google Maps (vía treg) → borrador de empresa.
// Porta `aLead` de prospector-crm (lib/treg.mjs).
//
// treg elige el proveedor en cada llamada y "shapes differ per provider".
// Se mapea la forma de dataforseo (la que respondió en la prueba real,
// ver __fixtures__/maps-dataforseo.json) y se cae a nombres genéricos
// (name/website/rating numérico/reviews) por si responde otro.
// ============================================================

import { normalizeArgentinePhone } from "@/lib/leads/phone";

export interface CompanyDraft {
  placeId: string;
  name: string;
  category: string | null;
  address: string | null;
  city: string | null;
  province: string | null;
  phoneE164: string | null;
  phoneDigits: string | null;
  phoneValid: boolean;
  website: string | null;
  domain: string | null;
  rating: number | null;
  reviews: number;
  isClaimed: boolean;
}

type Raw = Record<string, unknown>;

function s(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t ? t : null;
}

function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
}

function obj(v: unknown): Raw | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : null;
}

/**
 * URL segura para usar como href: solo http/https. Los datos vienen de
 * terceros (Google Maps, proveedores de treg) y un "javascript:" terminaría
 * ejecutándose al hacer clic en la ficha.
 */
export function safeHttpUrl(input: unknown): string | null {
  const raw = s(input);
  if (!raw) return null;
  try {
    const u = new URL(raw.includes("://") ? raw : `https://${raw}`);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.toString();
  } catch {
    return null;
  }
}

/** Dominios que no son "la web de la empresa": no sirven para buscar correos. */
const NON_COMPANY_DOMAINS = [
  "facebook.com",
  "instagram.com",
  "linktr.ee",
  "wa.me",
  "whatsapp.com",
  "google.com",
  "goo.gl",
  "business.site",
  "linkedin.com",
  "twitter.com",
  "x.com",
  "tiktok.com",
  "youtube.com",
  "mercadolibre.com.ar",
  "mercadoshops.com.ar",
];

/** Dominio registrable de una URL o host, sin `www.`; null si es una red social. */
export function companyDomain(input: string | null | undefined): string | null {
  const raw = s(input);
  if (!raw) return null;
  let host: string;
  try {
    host = new URL(raw.includes("://") ? raw : `https://${raw}`).hostname;
  } catch {
    return null;
  }
  host = host.toLowerCase().replace(/^www\./, "");
  if (!host.includes(".")) return null;
  if (NON_COMPANY_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`))) return null;
  return host;
}

export function mapPlace(raw: unknown): CompanyDraft | null {
  const p = obj(raw);
  if (!p) return null;

  const placeId = s(p.place_id) ?? s(p.placeId) ?? s(p.cid);
  const name = s(p.title) ?? s(p.name);
  if (!placeId || !name) return null;

  const ratingObj = obj(p.rating);
  const rating = ratingObj ? num(ratingObj.value) : num(p.rating);
  const reviews =
    (ratingObj ? num(ratingObj.votes_count) : null) ??
    num(p.reviews) ??
    num(p.user_ratings_total) ??
    num(p.reviews_count) ??
    0;

  const addressInfo = obj(p.address_info);
  const website = safeHttpUrl(s(p.url) ?? s(p.website));
  const phoneRaw = s(p.phone) ?? s(p.phone_number) ?? s(p.international_phone_number);
  const phone = phoneRaw ? normalizeArgentinePhone(phoneRaw) : null;

  return {
    placeId,
    name,
    category: s(p.category) ?? s(p.type_label) ?? null,
    address: s(p.address) ?? s(p.formatted_address),
    city: s(addressInfo?.city) ?? s(p.city),
    province: s(addressInfo?.region) ?? s(p.region) ?? s(p.state),
    phoneE164: phone?.e164 ?? null,
    phoneDigits: phone?.digits || null,
    phoneValid: phone?.valid ?? false,
    website,
    domain: companyDomain(s(p.domain) ?? website),
    rating: rating != null && rating >= 0 && rating <= 5 ? Math.round(rating * 10) / 10 : null,
    reviews: Math.min(10_000_000, Math.max(0, Math.round(reviews))),
    isClaimed: p.is_claimed === true,
  };
}

/** Extrae y mapea las filas de una respuesta de `treg.google.serp.maps`. */
export function mapPlacesResponse(data: unknown): CompanyDraft[] {
  const output = obj(obj(data)?.output);
  const places = Array.isArray(output?.places) ? output.places : [];
  const out: CompanyDraft[] = [];
  const seen = new Set<string>();
  for (const row of places) {
    const d = mapPlace(row);
    if (d && !seen.has(d.placeId)) {
      seen.add(d.placeId);
      out.push(d);
    }
  }
  return out;
}
