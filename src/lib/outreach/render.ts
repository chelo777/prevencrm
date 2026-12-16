// Armado del correo: variables, pie legal con baja y encabezados.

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

export function legalFooter(empresa: string, unsubscribeUrl: string): string {
  return [
    "--",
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
}

export function renderEmail(i: RenderInput): { subject: string; text: string } {
  const subject = fillVars(i.subject, i.vars).replace(/[\r\n]+/g, " ").trim().slice(0, 200);
  const body = fillVars(i.body, i.vars).replace(/\r\n/g, "\n").trim();
  const parts = [] as string[];
  if (i.testOriginalTo) parts.push(`[Modo prueba de PrevenCRM. En real iría a: ${i.testOriginalTo}]`, "");
  parts.push(body, "", legalFooter(i.vars.empresa, i.unsubscribeUrl), "");
  return { subject, text: parts.join("\n") };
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
