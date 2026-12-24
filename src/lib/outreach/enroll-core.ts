// Alta de empresas en una secuencia. La comparten la ruta (a mano, por ids o
// por filtro) y el cron (inicio automático). Quien llama ya acotó las
// empresas a la cuenta y al rol.

import type { SupabaseClient } from "@supabase/supabase-js";
import { pickEmail, skipReason, type EnrollCandidate, type SkipReason } from "./enroll";
import { addDays } from "./schedule";
import { logOutreachActivity } from "./send-cycle";

export const CANDIDATE_COLUMNS = "id, stage, deal_id, best_email, best_email_status, assigned_agent_id";
export type Candidate = EnrollCandidate & { assigned_agent_id: string | null };

export interface EnrollResult {
  enrolled: number;
  skipped: Partial<Record<SkipReason, number>>;
}

export async function enrollCompanies(
  admin: SupabaseClient,
  o: {
    accountId: string;
    sequenceId: string;
    firstWaitDays: number;
    companies: Candidate[];
    explicitEmail?: string | null;
    source: "manual" | "auto";
    /** A nombre de quién queda; null = se saltea. */
    enrolledBy: (c: Candidate) => string | null;
  },
  now = new Date(),
): Promise<EnrollResult> {
  const skipped: Partial<Record<SkipReason, number>> = {};
  const list = o.companies;
  if (list.length === 0) return { enrolled: 0, skipped };
  const ids = list.map((c) => c.id);
  const explicit = list.length === 1 ? (o.explicitEmail ?? null) : null;
  const [liveRes, sentRes, emailsRes] = await Promise.all([
    admin.from("outreach_enrollments").select("company_id").in("company_id", ids).in("status", ["active", "sending"]),
    // Los envíos de prueba fueron a la casilla de pruebas: la empresa no recibió nada.
    admin.from("outreach_messages").select("company_id").in("company_id", ids).eq("test_mode", false),
    explicit ? admin.from("company_emails").select("email, verify_status").eq("company_id", list[0].id) : Promise.resolve({ data: [], error: null }),
  ]);
  // Sin saber a quién ya se le escribió no se inscribe a nadie.
  for (const r of [liveRes, sentRes, emailsRes]) if (r.error) throw r.error;

  const chosen = new Map(
    list.map((c) => [c.id, pickEmail(c, (emailsRes.data ?? []) as { email: string; verify_status: string }[], explicit)] as const),
  );
  const emails = [...new Set([...chosen.values()].filter((e): e is string => Boolean(e)))];
  const suppressed = new Set<string>();
  if (emails.length) {
    const { data, error } = await admin.from("email_suppressions").select("email").eq("account_id", o.accountId).in("email", emails);
    if (error) throw error;
    for (const r of data ?? []) suppressed.add(r.email as string);
  }
  const opts = {
    live: new Set((liveRes.data ?? []).map((r) => r.company_id as string)),
    previouslyContacted: new Set((sentRes.data ?? []).map((r) => r.company_id as string)),
    suppressed,
  };

  const firstAt = addDays(now, o.firstWaitDays).toISOString();
  let enrolled = 0;
  // De a una: el índice único (una inscripción viva por empresa) puede
  // rechazar alguna por carrera sin tumbar el resto.
  for (const c of list) {
    const email = chosen.get(c.id) ?? null;
    const why = skipReason(c, email, opts);
    if (why) {
      skipped[why] = (skipped[why] ?? 0) + 1;
      continue;
    }
    const by = o.enrolledBy(c);
    if (!by) continue;
    const { error } = await admin.from("outreach_enrollments").insert({
      account_id: o.accountId,
      company_id: c.id,
      sequence_id: o.sequenceId,
      email,
      next_step: 1,
      next_send_at: firstAt,
      status: "active",
      enrolled_by: by,
      source: o.source,
    });
    if (error) {
      if (error.code === "23505") skipped.ya_en_secuencia = (skipped.ya_en_secuencia ?? 0) + 1;
      else console.error("[outreach] enroll insert:", error.message);
      continue;
    }
    enrolled++;
    await logOutreachActivity(admin, o.accountId, by, c.id, "company_enrolled", { sequence_id: o.sequenceId, email, source: o.source });
  }
  return { enrolled, skipped };
}
