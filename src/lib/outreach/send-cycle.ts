// Ciclo de envío (lo corre el cron cada 5 min): manda como mucho UN correo
// por corrida, respetando ventana horaria, rampa, espaciado aleatorio,
// bajas y la pausa de la casilla. Service role.

import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { startOfArgentinaDayIso } from "@/lib/prospecting/budget";
import type { OutreachConfig } from "./config";
import { buildHeaders, newMessageId, renderEmail } from "./render";
import { addDays, inSendWindow, nextGap, rampLimit } from "./schedule";
import { SendError, sendOne, smtpTransport } from "./transport";
import { unsubscribeSecret, unsubscribeToken } from "./unsubscribe";

/** Tope de seguridad en modo prueba (todo va a la casilla de pruebas). */
const TEST_MODE_DAILY_CAP = 60;
const STALE_SENDING_MIN = 15;

export type SendOutcome =
  | { sent: true; enrollmentId: string; step: number; to: string; deliveredTo: string }
  | { sent: false; reason: string };

interface MailboxState {
  address: string;
  next_send_after: string | null;
  paused_reason: string | null;
}

export async function loadMailboxState(admin: SupabaseClient, address: string): Promise<MailboxState> {
  const { data, error } = await admin
    .from("outreach_mailbox_state")
    .select("address, next_send_after, paused_reason")
    .eq("address", address)
    .maybeSingle();
  if (error) throw error;
  if (data) return data as MailboxState;
  const { error: e2 } = await admin.from("outreach_mailbox_state").upsert({ address }, { onConflict: "address", ignoreDuplicates: true });
  if (e2) throw e2;
  return { address, next_send_after: null, paused_reason: null };
}

export async function patchMailboxState(admin: SupabaseClient, address: string, patch: Record<string, unknown>) {
  await admin
    .from("outreach_mailbox_state")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("address", address);
}

export async function sentTodayCount(admin: SupabaseClient, address: string, now = new Date()): Promise<number> {
  const { count, error } = await admin
    .from("outreach_messages")
    .select("id", { count: "exact", head: true })
    .eq("from_email", address)
    .gte("sent_at", startOfArgentinaDayIso(now));
  if (error) throw error;
  return count ?? 0;
}

export async function firstRealSendAt(admin: SupabaseClient, address: string): Promise<Date | null> {
  const { data, error } = await admin
    .from("outreach_messages")
    .select("sent_at")
    .eq("from_email", address)
    .eq("test_mode", false)
    .order("sent_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data?.sent_at ? new Date(data.sent_at as string) : null;
}

export async function todayLimit(admin: SupabaseClient, cfg: OutreachConfig, now = new Date()): Promise<number> {
  if (cfg.testMode) return TEST_MODE_DAILY_CAP;
  return rampLimit(cfg.dailyLimit, await firstRealSendAt(admin, cfg.address), now);
}

/** Inscripciones que quedaron en 'sending' por un corte a mitad de envío. */
async function releaseStaleSending(admin: SupabaseClient, now: Date) {
  const cutoff = new Date(now.getTime() - STALE_SENDING_MIN * 60_000).toISOString();
  await admin.from("outreach_enrollments").update({ status: "active" }).eq("status", "sending").lt("updated_at", cutoff);
}

export async function stopEnrollment(admin: SupabaseClient, id: string, status: string, reason: string) {
  await admin
    .from("outreach_enrollments")
    .update({ status, stop_reason: reason, next_send_at: null, updated_at: new Date().toISOString() })
    .eq("id", id)
    .in("status", ["active", "sending", "finished"]);
}

export async function logOutreachActivity(
  admin: SupabaseClient,
  accountId: string,
  userId: string,
  companyId: string,
  action: string,
  meta: Record<string, unknown>,
  dealId: string | null = null,
) {
  await admin
    .from("activity_log")
    .insert({ account_id: accountId, user_id: userId, company_id: companyId, deal_id: dealId, action, meta })
    .then(
      () => {},
      () => {},
    );
}

export async function runSendCycle(admin: SupabaseClient, cfg: OutreachConfig, now = new Date()): Promise<SendOutcome> {
  if (cfg.testMode && !cfg.testRecipient) return { sent: false, reason: "test_mode_sin_destinatario" };
  const secret = unsubscribeSecret();
  if (!secret) return { sent: false, reason: "sin_encryption_key" };

  const state = await loadMailboxState(admin, cfg.address);
  await patchMailboxState(admin, cfg.address, { last_send_run_at: now.toISOString() });
  if (state.paused_reason) return { sent: false, reason: "casilla_pausada" };
  // En modo prueba no se espera la ventana: así se puede probar a cualquier hora.
  if (!cfg.testMode && !inSendWindow(now)) return { sent: false, reason: "fuera_de_horario" };
  if (state.next_send_after && new Date(state.next_send_after) > now) return { sent: false, reason: "espaciado" };

  const [sentToday, limit] = await Promise.all([sentTodayCount(admin, cfg.address, now), todayLimit(admin, cfg, now)]);
  if (sentToday >= limit) return { sent: false, reason: "tope_diario" };

  await releaseStaleSending(admin, now);

  // Reclamo atómico de UNA inscripción vencida.
  const { data: due, error: dueErr } = await admin
    .from("outreach_enrollments")
    .select("id")
    .eq("status", "active")
    .lte("next_send_at", now.toISOString())
    .order("next_send_at", { ascending: true })
    .limit(5);
  if (dueErr) throw dueErr;
  let claimed: Record<string, unknown> | null = null;
  for (const d of due ?? []) {
    const { data } = await admin
      .from("outreach_enrollments")
      .update({ status: "sending", updated_at: now.toISOString() })
      .eq("id", d.id)
      .eq("status", "active")
      .select("id, account_id, company_id, sequence_id, email, next_step, enrolled_by")
      .maybeSingle();
    if (data) {
      claimed = data;
      break;
    }
  }
  if (!claimed) return { sent: false, reason: "nada_para_enviar" };

  const enr = claimed as {
    id: string;
    account_id: string;
    company_id: string;
    sequence_id: string;
    email: string;
    next_step: number;
    enrolled_by: string;
  };
  const release = (patch: Record<string, unknown> = {}) =>
    admin
      .from("outreach_enrollments")
      .update({ status: "active", updated_at: new Date().toISOString(), ...patch })
      .eq("id", enr.id)
      .eq("status", "sending");

  const email = enr.email.toLowerCase();
  const [companyRes, seqRes, stepsRes, supRes, emailRowRes, prevRes] = await Promise.all([
    admin.from("companies").select("id, name, category, city, stage, deal_id").eq("id", enr.company_id).maybeSingle(),
    admin.from("email_sequences").select("id, active").eq("id", enr.sequence_id).maybeSingle(),
    admin.from("sequence_steps").select("position, wait_days, subject, body").eq("sequence_id", enr.sequence_id).order("position"),
    admin.from("email_suppressions").select("email").eq("account_id", enr.account_id).eq("email", email).maybeSingle(),
    admin.from("company_emails").select("verify_status").eq("company_id", enr.company_id).ilike("email", email).limit(1).maybeSingle(),
    admin
      .from("outreach_messages")
      .select("message_id, step_position")
      .eq("enrollment_id", enr.id)
      .order("step_position", { ascending: true }),
  ]);

  const company = companyRes.data as { name: string; category: string | null; city: string | null; stage: string; deal_id: string | null } | null;
  if (!company) {
    await stopEnrollment(admin, enr.id, "stopped", "empresa_borrada");
    return { sent: false, reason: "empresa_borrada" };
  }
  if (supRes.data) {
    await stopEnrollment(admin, enr.id, "unsubscribed", "en_lista_de_bajas");
    return { sent: false, reason: "baja" };
  }
  if (emailRowRes.data?.verify_status === "invalid") {
    await stopEnrollment(admin, enr.id, "bounced", "correo_invalido");
    return { sent: false, reason: "correo_invalido" };
  }
  if (["respondio", "reunion", "cliente", "descartado"].includes(company.stage)) {
    await stopEnrollment(admin, enr.id, "stopped", `etapa_${company.stage}`);
    return { sent: false, reason: "etapa" };
  }
  if (!seqRes.data?.active) {
    // Secuencia pausada: se reintenta mañana, sin perder el paso.
    await release({ next_send_at: addDays(now, 1).toISOString() });
    return { sent: false, reason: "secuencia_pausada" };
  }
  const steps = (stepsRes.data ?? []) as { position: number; wait_days: number; subject: string; body: string }[];
  const step = steps.find((s) => s.position === enr.next_step);
  if (!step) {
    await stopEnrollment(admin, enr.id, "finished", "sin_mas_pasos");
    return { sent: false, reason: "terminada" };
  }

  const token = unsubscribeToken(enr.id, secret);
  const unsubPage = `${cfg.publicBaseUrl}/baja/${token}`;
  const unsubOneClick = `${cfg.publicBaseUrl}/api/outreach/unsubscribe/${token}`;
  const deliveredTo = cfg.testMode ? (cfg.testRecipient as string) : email;
  const rendered = renderEmail({
    subject: step.subject,
    body: step.body,
    vars: { empresa: company.name, rubro: company.category, ciudad: company.city, asesor: cfg.fromName },
    unsubscribeUrl: unsubPage,
    testOriginalTo: cfg.testMode ? email : null,
  });
  const prev = (prevRes.data ?? []) as { message_id: string }[];
  const messageId = newMessageId(cfg.address, randomUUID());

  try {
    const t = smtpTransport(cfg);
    try {
      await sendOne(t, cfg, {
        to: deliveredTo,
        subject: rendered.subject,
        text: rendered.text,
        messageId,
        // Los recordatorios van en el mismo hilo que el primer correo.
        inReplyTo: prev.length ? prev[prev.length - 1].message_id : null,
        references: prev.map((p) => p.message_id),
        headers: buildHeaders(unsubOneClick, cfg.address),
      });
    } finally {
      t.close();
    }
  } catch (err) {
    const e = err instanceof SendError ? err : new SendError("temporary", String(err));
    if (e.kind === "auth") {
      await release();
      await patchMailboxState(admin, cfg.address, {
        paused_reason: `Gmail rechazó el acceso: ${e.message}`,
        paused_at: now.toISOString(),
        last_send_error: e.message,
      });
      return { sent: false, reason: "casilla_pausada_auth" };
    }
    if (e.kind === "recipient" && !cfg.testMode) {
      await stopEnrollment(admin, enr.id, "bounced", "rechazado_por_servidor");
      await admin.from("company_emails").update({ verify_status: "invalid" }).eq("company_id", enr.company_id).ilike("email", email);
      await admin
        .from("email_suppressions")
        .upsert({ account_id: enr.account_id, email, reason: "bounce" }, { onConflict: "account_id,email", ignoreDuplicates: true });
      await logOutreachActivity(admin, enr.account_id, enr.enrolled_by, enr.company_id, "company_bounced", { email, step: step.position });
      return { sent: false, reason: "rechazado" };
    }
    await release({ next_send_at: new Date(now.getTime() + 30 * 60_000).toISOString() });
    await patchMailboxState(admin, cfg.address, { last_send_error: e.message });
    return { sent: false, reason: "error_temporal" };
  }

  // Registro. Un fallo acá no debe reenviar: el correo ya salió.
  const { error: msgErr } = await admin.from("outreach_messages").insert({
    account_id: enr.account_id,
    enrollment_id: enr.id,
    company_id: enr.company_id,
    step_position: step.position,
    message_id: messageId,
    from_email: cfg.address,
    to_email: email,
    delivered_to: deliveredTo,
    test_mode: cfg.testMode,
    subject: rendered.subject,
    sent_at: now.toISOString(),
  });
  if (msgErr) console.error("[outreach/send] no se pudo registrar el correo enviado:", msgErr.message);
  const next = steps.find((s) => s.position === step.position + 1);
  await admin
    .from("outreach_enrollments")
    .update({
      status: next ? "active" : "finished",
      stop_reason: next ? null : "secuencia_completa",
      next_step: step.position + 1,
      next_send_at: next ? addDays(now, next.wait_days).toISOString() : null,
      last_sent_at: now.toISOString(),
      updated_at: now.toISOString(),
    })
    .eq("id", enr.id);
  if (company.stage === "nuevo") {
    await admin.from("companies").update({ stage: "contactado" }).eq("id", enr.company_id).eq("stage", "nuevo");
  }
  await patchMailboxState(admin, cfg.address, {
    next_send_after: (cfg.testMode ? new Date(now.getTime() + 60_000) : nextGap(now)).toISOString(),
    last_send_error: null,
  });
  await logOutreachActivity(admin, enr.account_id, enr.enrolled_by, enr.company_id, "company_email_sent", {
    step: step.position,
    to: email,
    test_mode: cfg.testMode,
  });
  return { sent: true, enrollmentId: enr.id, step: step.position, to: email, deliveredTo };
}
