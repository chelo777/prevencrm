// Ciclo de envío (lo corre el cron cada 5 min): manda como mucho UN correo
// por corrida, respetando ventana horaria, rampa, espaciado aleatorio,
// bajas y la pausa de la casilla. Service role.

import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { startOfArgentinaDayIso } from "@/lib/prospecting/budget";
import type { OutreachConfig } from "./config";
import { loadEmailStyle } from "./email-style-store";
import { buildHeaders, newMessageId, renderEmail } from "./render";
import { addDays, inSendWindow, nextGap, rampLimit } from "./schedule";
import { nextStepAfter, STEP_COLUMNS, stepConditionMet, type ConditionCompany, type SequenceStep } from "./sequence-model";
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

/**
 * ¿Hay alguna inscripción vencida (o colgada en 'sending')? Una consulta que
 * evita las ~8 de los ciclos de tareas y envío cuando no hay nada para hacer,
 * que es casi siempre: cada request cuenta para la cuota de registros de
 * Supabase. Si la consulta falla devuelve true: mejor correr de más.
 */
export async function hasDueWork(admin: SupabaseClient, now = new Date()): Promise<boolean> {
  const { data, error } = await admin
    .from("outreach_enrollments")
    .select("id")
    .or(`and(status.eq.active,next_send_at.lte.${now.toISOString()}),status.eq.sending`)
    .limit(1);
  if (error) {
    console.error("[outreach] no se pudo consultar el trabajo pendiente:", error.message);
    return true;
  }
  return (data ?? []).length > 0;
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

export interface ClaimedEnrollment {
  id: string;
  account_id: string;
  company_id: string;
  sequence_id: string;
  email: string;
  next_step: number;
  emails_sent: number;
  enrolled_by: string;
}

/** Reclamo atómico: solo una corrida se queda con la inscripción. */
export async function claimEnrollment(admin: SupabaseClient, id: string, now: Date): Promise<ClaimedEnrollment | null> {
  const { data } = await admin
    .from("outreach_enrollments")
    .update({ status: "sending", updated_at: now.toISOString() })
    .eq("id", id)
    .eq("status", "active")
    .select("id, account_id, company_id, sequence_id, email, next_step, emails_sent, enrolled_by")
    .maybeSingle();
  return (data as ClaimedEnrollment | null) ?? null;
}

export async function releaseEnrollment(admin: SupabaseClient, id: string, patch: Record<string, unknown> = {}) {
  await admin
    .from("outreach_enrollments")
    .update({ status: "active", updated_at: new Date().toISOString(), ...patch })
    .eq("id", id)
    .eq("status", "sending");
}

export interface CycleCompany extends ConditionCompany {
  name: string;
  category: string | null;
  city: string | null;
  stage: string;
  deal_id: string | null;
  assigned_agent_id: string | null;
}
export const CYCLE_COMPANY_COLUMNS =
  "id, name, category, city, stage, deal_id, assigned_agent_id, phone_e164, whatsapp_public, employees_est";

/** Motivo para cortar la secuencia antes de ejecutar un paso (null = sigue). */
export function exitReason(
  company: { stage: string } | null,
  suppressed: boolean,
  verifyStatus: string | null,
): { status: string; reason: string; outcome: string } | null {
  if (!company) return { status: "stopped", reason: "empresa_borrada", outcome: "empresa_borrada" };
  if (suppressed) return { status: "unsubscribed", reason: "en_lista_de_bajas", outcome: "baja" };
  if (verifyStatus === "invalid") return { status: "bounced", reason: "correo_invalido", outcome: "correo_invalido" };
  if (["respondio", "reunion", "cliente", "descartado"].includes(company.stage)) {
    return { status: "stopped", reason: `etapa_${company.stage}`, outcome: "etapa" };
  }
  return null;
}

/** Pasa al próximo paso (o termina). `extra` lleva lo propio del paso hecho. */
export async function advanceEnrollment(
  admin: SupabaseClient,
  enrollmentId: string,
  steps: SequenceStep[],
  done: SequenceStep,
  now: Date,
  extra: Record<string, unknown> = {},
) {
  const next = nextStepAfter(steps, done.position);
  await admin
    .from("outreach_enrollments")
    .update({
      status: next ? "active" : "finished",
      stop_reason: next ? null : "secuencia_completa",
      next_step: done.position + 1,
      next_send_at: next ? addDays(now, next.wait_days).toISOString() : null,
      updated_at: now.toISOString(),
      ...extra,
    })
    .eq("id", enrollmentId)
    .eq("status", "sending");
}

/**
 * Próximas inscripciones a las que les toca un correo: primero los
 * recordatorios (una conversación empezada no espera a las nuevas).
 */
async function dueEmailEnrollments(admin: SupabaseClient, now: Date): Promise<string[]> {
  const base = () =>
    admin
      .from("outreach_enrollments")
      .select("id, sequence_id, next_step")
      .eq("status", "active")
      .lte("next_send_at", now.toISOString())
      .order("next_send_at", { ascending: true })
      .limit(20);
  const [followups, fresh, actions] = await Promise.all([
    base().gt("emails_sent", 0),
    base().eq("emails_sent", 0),
    admin.from("sequence_steps").select("sequence_id, position").neq("kind", "email"),
  ]);
  for (const r of [followups, fresh, actions]) if (r.error) throw r.error;
  // Las tareas y cambios de etapa los ejecuta action-cycle.ts.
  const notEmail = new Set((actions.data ?? []).map((a) => `${a.sequence_id}:${a.position}`));
  return [...(followups.data ?? []), ...(fresh.data ?? [])]
    .filter((d) => !notEmail.has(`${d.sequence_id}:${d.next_step}`))
    .map((d) => d.id as string);
}

export async function runSendCycle(admin: SupabaseClient, cfg: OutreachConfig, now = new Date()): Promise<SendOutcome> {
  if (cfg.testMode && !cfg.testRecipient) return { sent: false, reason: "test_mode_sin_destinatario" };
  const secret = unsubscribeSecret();
  if (!secret) return { sent: false, reason: "sin_encryption_key" };

  const state = await loadMailboxState(admin, cfg.login);
  await patchMailboxState(admin, cfg.login, { last_send_run_at: now.toISOString() });
  if (state.paused_reason) return { sent: false, reason: "casilla_pausada" };
  // En modo prueba no se espera la ventana: así se puede probar a cualquier hora.
  if (!cfg.testMode && !inSendWindow(now)) return { sent: false, reason: "fuera_de_horario" };
  if (state.next_send_after && new Date(state.next_send_after) > now) return { sent: false, reason: "espaciado" };

  const [sentToday, limit] = await Promise.all([sentTodayCount(admin, cfg.address, now), todayLimit(admin, cfg, now)]);
  if (sentToday >= limit) return { sent: false, reason: "tope_diario" };

  await releaseStaleSending(admin, now);

  let enr: ClaimedEnrollment | null = null;
  for (const id of await dueEmailEnrollments(admin, now)) {
    enr = await claimEnrollment(admin, id, now);
    if (enr) break;
  }
  if (!enr) return { sent: false, reason: "nada_para_enviar" };
  const enrollmentId = enr.id;
  const release = (patch: Record<string, unknown> = {}) => releaseEnrollment(admin, enrollmentId, patch);

  const email = enr.email.toLowerCase();
  const [companyRes, seqRes, stepsRes, supRes, emailRowRes, prevRes, style] = await Promise.all([
    admin.from("companies").select(CYCLE_COMPANY_COLUMNS).eq("id", enr.company_id).maybeSingle(),
    admin.from("email_sequences").select("id, active").eq("id", enr.sequence_id).maybeSingle(),
    admin.from("sequence_steps").select(STEP_COLUMNS).eq("sequence_id", enr.sequence_id).order("position"),
    admin.from("email_suppressions").select("email").eq("account_id", enr.account_id).eq("email", email).maybeSingle(),
    admin.from("company_emails").select("verify_status").eq("company_id", enr.company_id).ilike("email", email).limit(1).maybeSingle(),
    admin
      .from("outreach_messages")
      .select("message_id, step_position")
      .eq("enrollment_id", enr.id)
      .order("step_position", { ascending: true }),
    loadEmailStyle(admin, enr.account_id),
  ]);
  // Una lectura fallida no es "la empresa no existe" ni "no quedan pasos":
  // se suelta y se reintenta, en vez de cortar la secuencia para siempre.
  const readError = companyRes.error ?? seqRes.error ?? stepsRes.error ?? supRes.error ?? emailRowRes.error;
  if (readError) {
    await release();
    throw readError;
  }

  const company = companyRes.data as unknown as CycleCompany | null;
  const exit = exitReason(company, Boolean(supRes.data), (emailRowRes.data?.verify_status as string | undefined) ?? null);
  if (exit || !company) {
    if (exit) await stopEnrollment(admin, enr.id, exit.status, exit.reason);
    return { sent: false, reason: exit?.outcome ?? "empresa_borrada" };
  }
  if (!seqRes.data?.active) {
    // Secuencia pausada: se reintenta mañana, sin perder el paso.
    await release({ next_send_at: addDays(now, 1).toISOString() });
    return { sent: false, reason: "secuencia_pausada" };
  }
  const steps = (stepsRes.data ?? []) as unknown as SequenceStep[];
  const step = steps.find((s) => s.position === enr.next_step);
  if (!step) {
    await stopEnrollment(admin, enr.id, "finished", "sin_mas_pasos");
    return { sent: false, reason: "terminada" };
  }
  if (step.kind !== "email" || !step.subject || !step.body) {
    await release();
    return { sent: false, reason: "paso_sin_correo" };
  }
  if (!stepConditionMet(step.condition, company)) {
    await advanceEnrollment(admin, enr.id, steps, step, now);
    return { sent: false, reason: "condicion_no_cumplida" };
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
    style,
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
        html: rendered.html,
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
      await patchMailboxState(admin, cfg.login, {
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
    await patchMailboxState(admin, cfg.login, { last_send_error: e.message });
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
    format: rendered.html ? "html" : "text",
    sent_at: now.toISOString(),
  });
  if (msgErr) console.error("[outreach/send] no se pudo registrar el correo enviado:", msgErr.message);
  await advanceEnrollment(admin, enr.id, steps, step, now, { last_sent_at: now.toISOString(), emails_sent: enr.emails_sent + 1 });
  if (company.stage === "nuevo") {
    await admin.from("companies").update({ stage: "contactado" }).eq("id", enr.company_id).eq("stage", "nuevo");
  }
  await patchMailboxState(admin, cfg.login, {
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
