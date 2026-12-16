// Clasificación de un correo entrante en la casilla de envío:
// respuesta real, pedido de baja, respuesta automática o rebote.
// Puro: recibe el correo ya parseado (mailparser) y el fuente crudo.

export type InboundKind = "reply" | "unsubscribe" | "auto_reply" | "bounce" | "ignore";

export interface InboundMail {
  from: string | null;          // dirección del remitente, minúsculas
  subject: string;
  headers: Record<string, string>; // claves en minúsculas
  text: string;                 // cuerpo en texto plano
  inReplyTo: string | null;
  references: string[];
  raw: string;                  // fuente completo (para rebotes)
}

export interface Classified {
  kind: InboundKind;
  /** Message-IDs nuestros que menciona (sin <>), en orden de aparición. */
  referencedIds: string[];
  /** En un rebote: el destinatario que falló, si se puede leer. */
  bouncedRecipient: string | null;
}

const BOUNCE_FROM = /^(mailer-daemon|postmaster|mail-daemon|bounce[s]?)@/i;
const AUTO_SUBJECT =
  /^(respuesta autom[aá]tica|auto(matic)?[- ]?reply|autoreply|out of (the )?office|fuera de (la )?oficina|ausente|vacaciones|estoy de vacaciones|automatische antwort)/i;
const BOUNCE_SUBJECT = /(undeliver|delivery status notification|failure notice|returned mail|no se pudo entregar|mail delivery (failed|subsystem)|non remis|rechazad)/i;

function stripId(s: string): string {
  return s.trim().replace(/^<|>$/g, "").trim().toLowerCase();
}

/** Message-IDs con nuestro dominio que aparecen en un texto. */
export function findOurIds(text: string, domain: string): string[] {
  const esc = domain.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`<([^<>\\s@]+@${esc})>`, "gi");
  const out: string[] = [];
  for (const m of text.matchAll(re)) {
    const id = m[1].toLowerCase();
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

/** Primeras líneas propias de la respuesta (sin lo citado). */
export function ownReplyText(text: string): string {
  const lines: string[] = [];
  for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
    if (/^>/.test(line)) break;
    if (/^(el|on) .{3,120}(escribió|wrote):?\s*$/i.test(line.trim())) break;
    if (/^-{2,}\s*(original message|mensaje original)/i.test(line.trim())) break;
    if (/^(de|from):\s/i.test(line.trim()) && lines.length > 0) break;
    lines.push(line);
  }
  return lines.join("\n").trim();
}

export function classifyInbound(m: InboundMail, ourDomain: string, ourAddress: string): Classified {
  const h = m.headers;
  const from = (m.from ?? "").toLowerCase();
  const contentType = (h["content-type"] ?? "").toLowerCase();

  // Bajas/respuestas que vienen de nosotros mismos (copias, pruebas internas) no cuentan.
  if (from === ourAddress.toLowerCase()) return { kind: "ignore", referencedIds: [], bouncedRecipient: null };

  const isBounce =
    contentType.includes("multipart/report") && contentType.includes("delivery-status")
      ? true
      : BOUNCE_FROM.test(from) && BOUNCE_SUBJECT.test(m.subject);
  if (isBounce) {
    const rcpt =
      /final-recipient:\s*rfc822;\s*<?([^\s>]+@[^\s>]+)>?/i.exec(m.raw)?.[1] ??
      /original-recipient:\s*rfc822;\s*<?([^\s>]+@[^\s>]+)>?/i.exec(m.raw)?.[1] ??
      null;
    return { kind: "bounce", referencedIds: findOurIds(m.raw, ourDomain), bouncedRecipient: rcpt?.toLowerCase() ?? null };
  }

  const threadIds = [m.inReplyTo ?? "", ...m.references]
    .flatMap((s) => s.split(/\s+/))
    .filter(Boolean)
    .map(stripId)
    .filter((id) => id.endsWith(`@${ourDomain.toLowerCase()}`));
  const referencedIds = [...new Set(threadIds)];

  const autoSubmitted = (h["auto-submitted"] ?? "").toLowerCase();
  const isAuto =
    (autoSubmitted !== "" && autoSubmitted !== "no") ||
    "x-autoreply" in h ||
    "x-autorespond" in h ||
    (h["precedence"] ?? "").toLowerCase().match(/^(auto_reply|bulk|junk)$/) != null ||
    AUTO_SUBJECT.test(m.subject.replace(/^(re|rv|fw|fwd):\s*/i, ""));
  if (isAuto) return { kind: "auto_reply", referencedIds, bouncedRecipient: null };

  const own = ownReplyText(m.text);
  const firstWords = own.toLowerCase().replace(/[^a-záéíóúñü\s]/g, " ").trim().split(/\s+/).slice(0, 4).join(" ");
  if (/^(baja|darme de baja|dar de baja|unsubscribe|no me escriban|no quiero recibir)/.test(firstWords) || /^baja\b/i.test(m.subject.replace(/^(re|rv):\s*/i, "")))
    return { kind: "unsubscribe", referencedIds, bouncedRecipient: null };

  return { kind: "reply", referencedIds, bouncedRecipient: null };
}
