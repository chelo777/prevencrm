// Adaptadores de Gmail: SMTP (nodemailer) para enviar, IMAP (imapflow +
// mailparser) para leer respuestas. Solo server-side.

import nodemailer, { type Transporter } from "nodemailer";
import { ImapFlow } from "imapflow";
import { simpleParser, type AddressObject } from "mailparser";
import type { OutreachConfig } from "./config";
import type { InboundMail } from "./inbound";

export type SendErrorKind = "auth" | "recipient" | "temporary";

export class SendError extends Error {
  constructor(public kind: SendErrorKind, message: string) {
    super(message);
  }
}

export interface OutgoingMail {
  to: string;
  subject: string;
  text: string;
  /** Versión con formato; el texto plano viaja siempre. */
  html?: string | null;
  messageId: string; // sin <>
  inReplyTo?: string | null;
  references?: string[];
  headers?: Record<string, string>;
}

export function smtpTransport(cfg: OutreachConfig): Transporter {
  return nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user: cfg.login, pass: cfg.appPassword },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
}

export async function sendOne(t: Transporter, cfg: OutreachConfig, m: OutgoingMail): Promise<void> {
  const replyTo = [cfg.replyTo, cfg.address].filter(Boolean).join(", ");
  try {
    const info = await t.sendMail({
      from: { name: cfg.fromName, address: cfg.address },
      to: m.to,
      replyTo,
      subject: m.subject,
      text: m.text,
      html: m.html ?? undefined,
      messageId: `<${m.messageId}>`,
      inReplyTo: m.inReplyTo ? `<${m.inReplyTo}>` : undefined,
      references: m.references?.length ? m.references.map((r) => `<${r}>`) : undefined,
      headers: m.headers,
    });
    if ((info.rejected?.length ?? 0) > 0) throw new SendError("recipient", `rechazado: ${String(info.response).slice(0, 200)}`);
  } catch (err) {
    if (err instanceof SendError) throw err;
    const e = err as { code?: string; responseCode?: number; response?: string; message?: string };
    const msg = String(e.response ?? e.message ?? err).slice(0, 300);
    if (e.code === "EAUTH" || e.responseCode === 535 || e.responseCode === 534) throw new SendError("auth", msg);
    if (e.responseCode && e.responseCode >= 550 && e.responseCode < 560) throw new SendError("recipient", msg);
    throw new SendError("temporary", msg);
  }
}

export interface FetchedMail {
  uid: number;
  mail: InboundMail;
}

function firstAddress(a: AddressObject | AddressObject[] | undefined): string | null {
  const list = Array.isArray(a) ? a : a ? [a] : [];
  for (const o of list) for (const v of o.value) if (v.address) return v.address.toLowerCase();
  return null;
}

const MAX_SOURCE_BYTES = 1_500_000;

/**
 * Lee los correos nuevos (UID > lastUid) del INBOX sin marcarlos como
 * leídos. Si cambió UIDVALIDITY, arranca desde el próximo UID (no
 * reprocesa la casilla entera).
 */
export async function fetchNewMail(
  cfg: OutreachConfig,
  lastUid: number,
  uidValidity: number | null,
  max = 40,
): Promise<{ uidValidity: number; lastUid: number; mails: FetchedMail[] }> {
  const client = new ImapFlow({
    host: "imap.gmail.com",
    port: 993,
    secure: true,
    auth: { user: cfg.login, pass: cfg.appPassword },
    logger: false,
  });
  await client.connect();
  const lock = await client.getMailboxLock("INBOX", { readOnly: true });
  try {
    const box = client.mailbox;
    if (!box) throw new Error("No se pudo abrir INBOX");
    const validity = Number(box.uidValidity);
    let base = lastUid;
    if (uidValidity !== null && uidValidity !== validity) base = Number(box.uidNext) - 1;
    const from = base + 1;
    const mails: FetchedMail[] = [];
    let maxUid = from - 1;
    if (Number(box.uidNext) > from) {
      for await (const msg of client.fetch(`${from}:*`, { uid: true, size: true, source: true }, { uid: true })) {
        if (msg.uid < from) continue; // "N:*" devuelve el último si N no existe
        maxUid = Math.max(maxUid, msg.uid);
        if (!msg.source || (msg.size ?? 0) > MAX_SOURCE_BYTES) continue;
        const raw = msg.source.toString("utf8");
        const p = await simpleParser(msg.source);
        const headers: Record<string, string> = {};
        for (const [k, v] of p.headers) headers[k.toLowerCase()] = typeof v === "string" ? v : JSON.stringify(v);
        const ct = p.headers.get("content-type") as { value?: string; params?: Record<string, string> } | undefined;
        if (ct?.value) headers["content-type"] = `${ct.value}; ${Object.entries(ct.params ?? {}).map(([a, b]) => `${a}=${b}`).join("; ")}`;
        const refs = Array.isArray(p.references) ? p.references : p.references ? [p.references] : [];
        mails.push({
          uid: msg.uid,
          mail: {
            from: firstAddress(p.from),
            subject: p.subject ?? "",
            headers,
            text: p.text ?? "",
            inReplyTo: p.inReplyTo ?? null,
            references: refs,
            raw,
          },
        });
        if (mails.length >= max) break;
      }
    }
    return { uidValidity: validity, lastUid: Math.max(base, maxUid), mails };
  } finally {
    lock.release();
    await client.logout().catch(() => {});
  }
}
