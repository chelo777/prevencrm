// Diseño de los correos de prospección (outreach_email_settings.config).
// Puro: lo usan el servidor al enviar y el navegador en la vista previa.

export const EMAIL_FONTS = {
  default: { label: "La del programa de correo", css: "" },
  arial: { label: "Arial", css: "Arial, Helvetica, sans-serif" },
  verdana: { label: "Verdana", css: "Verdana, Geneva, sans-serif" },
  tahoma: { label: "Tahoma", css: "Tahoma, Geneva, sans-serif" },
  trebuchet: { label: "Trebuchet MS", css: "'Trebuchet MS', Helvetica, sans-serif" },
  georgia: { label: "Georgia", css: "Georgia, 'Times New Roman', serif" },
  times: { label: "Times New Roman", css: "'Times New Roman', Times, serif" },
} as const;
export type EmailFont = keyof typeof EMAIL_FONTS;

export const ACCENTS = {
  none: { label: "Sin línea", css: "" },
  gray: { label: "Gris", css: "#9ca3af" },
  blue: { label: "Azul", css: "#2563eb" },
  pink: { label: "Rosa", css: "#db2777" },
  green: { label: "Verde", css: "#059669" },
} as const;
export type Accent = keyof typeof ACCENTS;

export const BODY_SIZES = [14, 15, 16] as const;
/** Por debajo de 11 px el enlace de baja deja de leerse: no se ofrece. */
export const FOOTER_SIZES = [11, 12, 13] as const;

export const DEFAULT_ROLE = "Asesor comercial de Prevención Salud";

export interface EmailSignature {
  enabled: boolean;
  /** Vacío = el nombre del remitente. */
  name: string;
  role: string;
  extra: string;
  phone: string;
  website: string;
  logoUrl: string;
  accent: Accent;
}

export interface EmailStyle {
  format: "text" | "html";
  font: EmailFont;
  size: number;
  footerSize: number;
  signature: EmailSignature;
}

export const DEFAULT_EMAIL_STYLE: EmailStyle = {
  format: "text",
  font: "default",
  size: 15,
  footerSize: 11,
  signature: { enabled: false, name: "", role: DEFAULT_ROLE, extra: "", phone: "", website: "", logoUrl: "", accent: "none" },
};

function text(v: unknown, max: number): string {
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

function httpsUrl(v: unknown): string {
  const t = text(v, 300);
  if (!t) return "";
  try {
    const u = new URL(/^[a-z]+:/i.test(t) ? t : `https://${t}`);
    return u.protocol === "https:" && u.hostname.includes(".") ? u.toString().replace(/\/$/, "") : "";
  } catch {
    return "";
  }
}

function has<T extends object>(o: T, k: unknown): k is keyof T {
  return typeof k === "string" && Object.prototype.hasOwnProperty.call(o, k);
}

/** Lee lo guardado; cualquier valor raro cae al predeterminado. Nunca falla. */
export function parseEmailStyle(raw: unknown): EmailStyle {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const s = (r.signature && typeof r.signature === "object" ? r.signature : {}) as Record<string, unknown>;
  const d = DEFAULT_EMAIL_STYLE;
  return {
    format: r.format === "html" ? "html" : "text",
    font: has(EMAIL_FONTS, r.font) ? r.font : d.font,
    size: (BODY_SIZES as readonly unknown[]).includes(r.size) ? (r.size as number) : d.size,
    footerSize: (FOOTER_SIZES as readonly unknown[]).includes(r.footerSize) ? (r.footerSize as number) : d.footerSize,
    signature: {
      enabled: s.enabled === true,
      name: text(s.name, 80),
      role: text(s.role, 120) || DEFAULT_ROLE,
      extra: text(s.extra, 120),
      phone: text(s.phone, 40),
      website: httpsUrl(s.website),
      logoUrl: httpsUrl(s.logoUrl),
      accent: has(ACCENTS, s.accent) ? s.accent : "none",
    },
  };
}

/** Errores para mostrarle al admin antes de guardar (null = está bien). */
export function emailStyleError(raw: unknown): string | null {
  const s = ((raw as { signature?: Record<string, unknown> } | null)?.signature ?? {}) as Record<string, unknown>;
  // Manual de marca: la firma es del asesor, no de la empresa.
  if (/^\s*(prevenci[oó]n\s*salud|sancor)/i.test(String(s.name ?? ""))) {
    return "La firma tiene que llevar el nombre del asesor, no el de la empresa";
  }
  if (text(s.website, 300) && !httpsUrl(s.website)) return "La dirección web de la firma no es válida";
  if (text(s.logoUrl, 300) && !httpsUrl(s.logoUrl)) return "La dirección del logo tiene que empezar con https://";
  return null;
}

/**
 * Las secuencias viejas traen la firma escrita en el cuerpo. Con la firma
 * configurada se saca esa para no firmar dos veces; el saludo queda.
 */
export function stripWrittenSignature(body: string): string {
  return body
    .replace(/\{asesor\}[ \t]*(?:\r?\n[^\r\n]{0,120}){0,4}\s*$/i, (m, offset: number) =>
      // Solo si {asesor} arranca la línea: "Soy {asesor}, ..." no es una firma.
      offset === 0 || body[offset - 1] === "\n" ? "" : m,
    )
    .trimEnd();
}
