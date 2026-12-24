// Pasos de una secuencia que no son correos: tarea para el asesor y cambio de
// etapa. También saltea los correos cuya condición no se cumple. Lo corre el
// cron antes del envío; no consume el tope diario ni el espaciado.

import type { SupabaseClient } from "@supabase/supabase-js";
import { followupForStage } from "@/lib/prospecting/stages";
import { isPushConfigured, sendPushToUsers } from "@/lib/push/webpush";
import { addDays, inSendWindow } from "./schedule";
import {
  advanceEnrollment,
  claimEnrollment,
  CYCLE_COMPANY_COLUMNS,
  exitReason,
  logOutreachActivity,
  releaseEnrollment,
  stopEnrollment,
  type CycleCompany,
} from "./send-cycle";
import { STEP_COLUMNS, stepConditionMet, type SequenceStep } from "./sequence-model";

const MAX_PER_RUN = 20;

export interface ActionSummary {
  tasks: number;
  stages: number;
  skipped: number;
  stopped: number;
}

type StepRow = SequenceStep & { sequence_id: string };

export async function runActionSteps(admin: SupabaseClient, opts: { testMode: boolean }, now = new Date()): Promise<ActionSummary> {
  const sum: ActionSummary = { tasks: 0, stages: 0, skipped: 0, stopped: 0 };
  // Nadie quiere una tarea a las 3 de la mañana: mismo horario que los correos.
  if (!opts.testMode && !inSendWindow(now)) return sum;

  const { data: special, error } = await admin
    .from("sequence_steps")
    .select("sequence_id, position")
    .or("kind.neq.email,condition.not.is.null");
  if (error) throw error;
  if (!special?.length) return sum;

  const due: string[] = [];
  for (const s of special) {
    if (due.length >= MAX_PER_RUN) break;
    const { data, error: dueErr } = await admin
      .from("outreach_enrollments")
      .select("id")
      .eq("status", "active")
      .eq("sequence_id", s.sequence_id)
      .eq("next_step", s.position)
      .lte("next_send_at", now.toISOString())
      .order("next_send_at", { ascending: true })
      .limit(MAX_PER_RUN - due.length);
    if (dueErr) throw dueErr;
    due.push(...(data ?? []).map((d) => d.id as string));
  }
  if (due.length === 0) return sum;

  const seqIds = [...new Set(special.map((s) => s.sequence_id as string))];
  const [stepsRes, seqRes] = await Promise.all([
    admin.from("sequence_steps").select(`sequence_id, ${STEP_COLUMNS}`).in("sequence_id", seqIds).order("position"),
    admin.from("email_sequences").select("id, name, active").in("id", seqIds),
  ]);
  if (stepsRes.error) throw stepsRes.error;
  if (seqRes.error) throw seqRes.error;
  const steps = (stepsRes.data ?? []) as unknown as StepRow[];
  const sequences = new Map((seqRes.data ?? []).map((s) => [s.id as string, s as { name: string; active: boolean }]));

  for (const id of due) {
    const enr = await claimEnrollment(admin, id, now);
    if (!enr) continue;
    try {
      const mine = steps.filter((s) => s.sequence_id === enr.sequence_id);
      const step = mine.find((s) => s.position === enr.next_step);
      const seq = sequences.get(enr.sequence_id);
      if (!step || !seq?.active) {
        await releaseEnrollment(admin, enr.id, { next_send_at: addDays(now, 1).toISOString() });
        continue;
      }
      const email = enr.email.toLowerCase();
      const [companyRes, supRes] = await Promise.all([
        admin.from("companies").select(CYCLE_COMPANY_COLUMNS).eq("id", enr.company_id).maybeSingle(),
        admin.from("email_suppressions").select("email").eq("account_id", enr.account_id).eq("email", email).maybeSingle(),
      ]);
      if (companyRes.error) throw companyRes.error;
      if (supRes.error) throw supRes.error;
      const company = companyRes.data as unknown as CycleCompany | null;
      const exit = exitReason(company, Boolean(supRes.data), null);
      if (exit || !company) {
        if (exit) await stopEnrollment(admin, enr.id, exit.status, exit.reason);
        sum.stopped++;
        continue;
      }
      if (!stepConditionMet(step.condition, company)) {
        await advanceEnrollment(admin, enr.id, mine, step, now);
        sum.skipped++;
        continue;
      }
      if (step.kind === "email") {
        await releaseEnrollment(admin, enr.id); // le toca al ciclo de envío
        continue;
      }

      // Se avanza ANTES de actuar: si algo falla después, no se repite el aviso.
      await advanceEnrollment(admin, enr.id, mine, step, now);
      const owner = company.assigned_agent_id ?? enr.enrolled_by;
      if (step.kind === "task") {
        const title = step.config.title ?? "Seguimiento";
        await admin.from("companies").update({ next_followup_at: now.toISOString() }).eq("id", enr.company_id);
        await notifyTask(admin, enr.account_id, owner, enr.company_id, title, company, seq.name);
        await logOutreachActivity(admin, enr.account_id, owner, enr.company_id, "company_task_created", { title });
        sum.tasks++;
      } else if (step.config.stage) {
        const followup = followupForStage(step.config.stage, now);
        await admin
          .from("companies")
          .update({ stage: step.config.stage, ...(followup !== undefined ? { next_followup_at: followup } : {}) })
          .eq("id", enr.company_id);
        await logOutreachActivity(admin, enr.account_id, owner, enr.company_id, "company_stage_change", {
          stage: step.config.stage,
          sequence: seq.name,
        });
        sum.stages++;
      }
    } catch (err) {
      console.error("[outreach/actions]", enr.id, err);
      await releaseEnrollment(admin, enr.id, { next_send_at: new Date(now.getTime() + 30 * 60_000).toISOString() });
    }
  }
  return sum;
}

async function notifyTask(
  admin: SupabaseClient,
  accountId: string,
  userId: string,
  companyId: string,
  task: string,
  company: CycleCompany,
  sequence: string,
) {
  const title = `${task}: ${company.name}`;
  const body = [company.phone_e164, company.city, `Secuencia “${sequence}”`].filter(Boolean).join(" · ");
  const { error } = await admin.from("notifications").insert({
    account_id: accountId,
    user_id: userId,
    type: "company_task",
    company_id: companyId,
    title,
    body,
  });
  if (error) console.error("[outreach/actions] no se pudo notificar:", error.message);
  if (isPushConfigured()) {
    await sendPushToUsers(admin, [userId], { title, body, url: `/empresas?empresa=${companyId}`, tag: `company-task-${companyId}` }).catch(
      () => {},
    );
  }
}
