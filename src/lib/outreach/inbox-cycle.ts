// Ciclo de lectura de respuestas (lo corre el cron antes de enviar):
// lee por IMAP la casilla de envío y, según el tipo de correo,
// marca respuesta (corta la secuencia, convierte en oportunidad y avisa),
// baja, rebote o respuesta automática. Service role. Idempotente.

import type { SupabaseClient } from "@supabase/supabase-js";
import { convertCompany, type ConvertibleCompany } from "@/lib/prospecting/convert";
import { isPushConfigured, sendPushToUsers } from "@/lib/push/webpush";
import type { OutreachConfig } from "./config";
import { classifyInbound, type Classified } from "./inbound";
import { addDays } from "./schedule";
import { loadMailboxState, logOutreachActivity, patchMailboxState, stopEnrollment } from "./send-cycle";
import { fetchNewMail, type FetchedMail } from "./transport";

export interface InboxSummary {
  read: number;
  replies: number;
  unsubscribes: number;
  bounces: number;
  autoReplies: number;
  unmatched: number;
}

interface MatchedMessage {
  id: string;
  account_id: string;
  enrollment_id: string;
  company_id: string;
  to_email: string;
}

async function matchMessage(admin: SupabaseClient, c: Classified, from: string | null): Promise<MatchedMessage | null> {
  const cols = "id, account_id, enrollment_id, company_id, to_email";
  if (c.referencedIds.length > 0) {
    const { data } = await admin.from("outreach_messages").select(cols).in("message_id", c.referencedIds).limit(1);
    if (data?.[0]) return data[0] as MatchedMessage;
  }
  // Respaldo: el remitente es el destinatario real de un envío (no aplica en modo prueba).
  const addr = (c.kind === "bounce" ? c.bouncedRecipient : from)?.toLowerCase();
  if (!addr) return null;
  const { data } = await admin
    .from("outreach_messages")
    .select(cols)
    .eq("to_email", addr)
    .eq("test_mode", false)
    .order("sent_at", { ascending: false })
    .limit(1);
  return (data?.[0] as MatchedMessage | undefined) ?? null;
}

async function loadEnrollment(admin: SupabaseClient, id: string) {
  const { data } = await admin
    .from("outreach_enrollments")
    .select("id, status, email, enrolled_by, next_send_at")
    .eq("id", id)
    .maybeSingle();
  return data as { id: string; status: string; email: string; enrolled_by: string; next_send_at: string | null } | null;
}

async function handleReply(admin: SupabaseClient, m: MatchedMessage, fromAddr: string | null, now: Date): Promise<boolean> {
  const enr = await loadEnrollment(admin, m.enrollment_id);
  if (!enr) return false;
  await admin.from("outreach_messages").update({ status: "replied" }).eq("id", m.id);
  if (enr.status === "replied") return false; // ya procesada: no repetir aviso ni oportunidad
  await admin
    .from("outreach_enrollments")
    .update({ status: "replied", replied_at: now.toISOString(), next_send_at: null, stop_reason: "respondio", updated_at: now.toISOString() })
    .eq("id", enr.id);

  const { data: company } = await admin
    .from("companies")
    .select("id, name, phone_e164, best_email, deal_id, contact_id, assigned_agent_id, stage")
    .eq("id", m.company_id)
    .maybeSingle();
  if (!company) return true;
  const owner = (company.assigned_agent_id as string | null) ?? enr.enrolled_by;

  let dealId: string | null = (company.deal_id as string | null) ?? null;
  try {
    const r = await convertCompany(admin, m.account_id, owner, company as ConvertibleCompany, { isAdmin: true });
    dealId = r.dealId;
  } catch (err) {
    console.error("[outreach/inbox] no se pudo crear la oportunidad:", err);
    if (["nuevo", "contactado"].includes(company.stage as string)) {
      await admin.from("companies").update({ stage: "respondio" }).eq("id", company.id);
    }
  }

  await logOutreachActivity(admin, m.account_id, owner, m.company_id, "company_replied", { from: fromAddr }, dealId);

  const title = `Respondió ${company.name as string}`;
  const body = "Contestó el correo de prospección. Ya está en el embudo Corporativo.";
  const { error: nErr } = await admin.from("notifications").insert({
    account_id: m.account_id,
    user_id: owner,
    type: "company_replied",
    company_id: m.company_id,
    contact_id: (company.contact_id as string | null) ?? null,
    actor_user_id: null,
    title,
    body,
  });
  if (nErr) console.error("[outreach/inbox] no se pudo notificar:", nErr.message);
  if (isPushConfigured()) {
    await sendPushToUsers(admin, [owner], { title, body, url: `/empresas?empresa=${m.company_id}`, tag: `company-reply-${m.company_id}` }).catch(
      () => {},
    );
  }
  return true;
}

async function suppress(admin: SupabaseClient, accountId: string, email: string, reason: "unsubscribe" | "bounce") {
  await admin
    .from("email_suppressions")
    .upsert({ account_id: accountId, email: email.toLowerCase(), reason }, { onConflict: "account_id,email", ignoreDuplicates: true });
}

export async function applyInbound(
  admin: SupabaseClient,
  cfg: OutreachConfig,
  f: FetchedMail,
  summary: InboxSummary,
  now = new Date(),
): Promise<void> {
  const domain = cfg.address.split("@")[1];
  const c = classifyInbound(f.mail, domain, cfg.address);
  if (c.kind === "ignore") return;
  const m = await matchMessage(admin, c, f.mail.from);
  if (!m) {
    summary.unmatched++;
    return;
  }
  const enr = await loadEnrollment(admin, m.enrollment_id);
  const actor = enr?.enrolled_by;

  if (c.kind === "reply") {
    if (await handleReply(admin, m, f.mail.from, now)) summary.replies++;
    return;
  }
  if (c.kind === "unsubscribe") {
    await suppress(admin, m.account_id, m.to_email, "unsubscribe");
    await stopEnrollment(admin, m.enrollment_id, "unsubscribed", "pidio_baja_por_correo");
    if (actor) await logOutreachActivity(admin, m.account_id, actor, m.company_id, "company_unsubscribed", { via: "respuesta" });
    summary.unsubscribes++;
    return;
  }
  if (c.kind === "bounce") {
    await admin.from("outreach_messages").update({ status: "bounced" }).eq("id", m.id);
    await stopEnrollment(admin, m.enrollment_id, "bounced", "rebote");
    await admin.from("company_emails").update({ verify_status: "invalid" }).eq("company_id", m.company_id).ilike("email", m.to_email);
    // Se suprime el correo de la empresa (en modo prueba el rebote es de la casilla de pruebas: no se suprime nada real).
    const bounced = (c.bouncedRecipient ?? m.to_email).toLowerCase();
    if (bounced !== cfg.testRecipient) await suppress(admin, m.account_id, m.to_email, "bounce");
    if (actor) await logOutreachActivity(admin, m.account_id, actor, m.company_id, "company_bounced", { email: m.to_email });
    summary.bounces++;
    return;
  }
  // Respuesta automática (vacaciones): no cuenta; corre el próximo paso unos días.
  if (enr?.status === "active" && enr.next_send_at && new Date(enr.next_send_at) < addDays(now, 3)) {
    await admin.from("outreach_enrollments").update({ next_send_at: addDays(now, 3).toISOString() }).eq("id", enr.id).eq("status", "active");
  }
  summary.autoReplies++;
}

export async function runInboxCycle(admin: SupabaseClient, cfg: OutreachConfig, now = new Date()): Promise<InboxSummary> {
  const summary: InboxSummary = { read: 0, replies: 0, unsubscribes: 0, bounces: 0, autoReplies: 0, unmatched: 0 };
  const { data: st, error: stErr } = await admin
    .from("outreach_mailbox_state")
    .select("imap_uidvalidity, imap_last_uid")
    .eq("address", cfg.login)
    .maybeSingle();
  // Sin saber por dónde iba no se lee: se repetirían o saltearían correos.
  if (stErr) throw stErr;
  if (!st) await loadMailboxState(admin, cfg.login); // crea la fila la primera vez
  try {
    const res = await fetchNewMail(cfg, Number(st?.imap_last_uid ?? 0), st?.imap_uidvalidity != null ? Number(st.imap_uidvalidity) : null);
    for (const f of res.mails) {
      summary.read++;
      try {
        await applyInbound(admin, cfg, f, summary, now);
      } catch (err) {
        console.error(`[outreach/inbox] uid ${f.uid}:`, err);
      }
    }
    await patchMailboxState(admin, cfg.login, {
      imap_uidvalidity: res.uidValidity,
      imap_last_uid: res.lastUid,
      last_inbox_run_at: now.toISOString(),
      last_inbox_error: null,
    });
  } catch (err) {
    const msg = String((err as { responseText?: string; message?: string })?.responseText ?? (err as Error)?.message ?? err).slice(0, 300);
    await patchMailboxState(admin, cfg.login, { last_inbox_run_at: now.toISOString(), last_inbox_error: msg });
    throw err;
  }
  return summary;
}
