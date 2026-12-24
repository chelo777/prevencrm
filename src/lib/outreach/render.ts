// Armado del correo: variables, pie legal con baja y encabezados.

import { ACCENTS, DEFAULT_EMAIL_STYLE, EMAIL_FONTS, stripWrittenSignature, type EmailStyle } from "./email-style";

export interface TemplateVars {
  empresa: string;
  rubro: string | null;
  ciudad: string | null;
  asesor: string;
}

export const TEMPLATE_VARIABLES = ["{empresa}", "{rubro}", "{ciudad}", "{asesor}"] as const;

/** Reemplaza variables; si falta un dato queda un texto neutro, nunca "{rubro}" ni "null". */
export function fillVars(text: string, v: TemplateVars): string {
  const map: Record<string, string> = {
    empresa: v.empresa.trim() || "tu empresa",
    rubro: (v.rubro ?? "").trim().toLowerCase() || "tu rubro",
    ciudad: (v.ciudad ?? "").trim() || "tu zona",
    asesor: v.asesor.trim(),
  };
  return text.replace(/\{(empresa|rubro|ciudad|asesor)\}/gi, (_, k: string) => map[k.toLowerCase()]);
}

export function legalFooter(empresa: string, unsubscribeUrl: string, sender = ""): string {
  return [
    "--",
    ...(sender ? [sender] : []),
    `Encontré el contacto de ${empresa.trim() || "tu empresa"} en fuentes públicas (Google Maps y su sitio web).`,
    `Si no querés recibir más correos, respondé "baja" o entrá a ${unsubscribeUrl}`,
  ].join("\n");
}

export interface RenderInput {
  subject: string;
  body: string;
  vars: TemplateVars;
  unsubscribeUrl: string;
  /** En modo prueba: el destinatario real, que se indica arriba del cuerpo. */
  testOriginalTo?: string | null;
  /** Diseño de la cuenta; sin él, texto plano. */
  style?: EmailStyle;
}

export interface RenderedEmail {
  subject: string;
  text: string;
  /** null = solo texto plano. */
  html: string | null;
}

export function escapeHtml(v: string): string {
  return v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function signatureLines(style: EmailStyle, vars: TemplateVars): string[] {
  const s = style.signature;
  return [
    s.name || vars.asesor.trim(),
    s.role,
    s.extra,
    [s.phone, s.website.replace(/^https:\/\//, "")].filter(Boolean).join(" · "),
  ].filter(Boolean);
}

/**
 * HTML mínimo: estilos en línea y nada más (sin tablas, botones ni píxel de
 * seguimiento), para que se lea como un correo escrito a mano.
 */
function renderHtml(i: RenderInput, body: string, style: EmailStyle, sender: string): string {
  const e = escapeHtml;
  const font = EMAIL_FONTS[style.font].css;
  const paragraphs = body
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px">${e(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
  const s = style.signature;
  let signature = "";
  if (s.enabled) {
    const [name, ...rest] = signatureLines(style, i.vars);
    const accent = ACCENTS[s.accent].css;
    signature =
      `<div style="margin:4px 0 0;line-height:1.45${accent ? `;border-left:3px solid ${accent};padding-left:12px` : ""}">` +
      `<strong>${e(name)}</strong>${rest.map((l) => `<br>${e(l)}`).join("")}` +
      (s.logoUrl ? `<br><img src="${e(s.logoUrl)}" alt="" height="32" style="height:32px;margin-top:8px;border:0">` : "") +
      `</div>`;
  }
  const size = Math.max(11, style.footerSize);
  const footer =
    `<div style="margin-top:28px;font-size:${size}px;line-height:1.45;color:#6b7280">` +
    (sender ? `${e(sender)} ` : "") +
    `Encontré el contacto de ${e(i.vars.empresa.trim() || "tu empresa")} en fuentes públicas (Google Maps y su sitio web). ` +
    `Si no querés recibir más correos, respondé &quot;baja&quot; o ` +
    `<a href="${e(i.unsubscribeUrl)}" style="color:#6b7280;text-decoration:underline">date de baja acá</a>.</div>`;
  const test = i.testOriginalTo
    ? `<p style="margin:0 0 14px;color:#92400e">[Modo prueba de PrevenCRM. En real iría a: ${e(i.testOriginalTo)}]</p>`
    : "";
  return `<div style="${font ? `font-family:${font};` : ""}font-size:${style.size}px;line-height:1.55;color:#1f2937">${test}${paragraphs}${signature}${footer}</div>`;
}

export function renderEmail(i: RenderInput): RenderedEmail {
  const style = i.style ?? DEFAULT_EMAIL_STYLE;
  const signed = style.signature.enabled;
  const subject = fillVars(i.subject, i.vars).replace(/[\r\n]+/g, " ").trim().slice(0, 200);
  const template = signed ? stripWrittenSignature(i.body) : i.body;
  const body = fillVars(template, i.vars).replace(/\r\n/g, "\n").trim();
  // Nombre y cargo de quien escribe tienen que estar siempre: en la firma, en el texto o, si no, en el pie.
  const named = signed || (/\{asesor\}/i.test(i.body) && /asesora? comercial/i.test(i.body));
  const sender = named || !i.vars.asesor.trim() ? "" : `Te escribe ${i.vars.asesor.trim()}, ${style.signature.role}.`;
  const parts = [] as string[];
  if (i.testOriginalTo) parts.push(`[Modo prueba de PrevenCRM. En real iría a: ${i.testOriginalTo}]`, "");
  parts.push(body, "");
  if (signed) parts.push(...signatureLines(style, i.vars), "");
  parts.push(legalFooter(i.vars.empresa, i.unsubscribeUrl, sender), "");
  return { subject, text: parts.join("\n"), html: style.format === "html" ? renderHtml(i, body, style, sender) : null };
}

export function buildHeaders(unsubscribeUrl: string, unsubscribeMailto: string): Record<string, string> {
  return {
    "List-Unsubscribe": `<${unsubscribeUrl}>, <mailto:${unsubscribeMailto}?subject=baja>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
}

/** Message-ID propio, sin <>, con el dominio de la casilla. */
export function newMessageId(fromAddress: string, uuid: string): string {
  const domain = fromAddress.split("@")[1] ?? "localhost";
  return `${uuid}@${domain}`;
}
