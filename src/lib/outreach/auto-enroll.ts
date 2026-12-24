// Inicio automático: las secuencias 'auto' suman solas las empresas nuevas
// que cumplen su filtro, hasta su tope por día. Lo corre el cron.

import type { SupabaseClient } from "@supabase/supabase-js";
import { startOfArgentinaDayIso } from "@/lib/prospecting/budget";
import { applyCompanyFilter, parseCompanyFilter } from "@/lib/prospecting/company-filter";
import { CANDIDATE_COLUMNS, enrollCompanies, type Candidate } from "./enroll-core";
import { inSendWindow } from "./schedule";
import { parseEntryFilter, type EntryFilter } from "./sequence-model";

const EVERY_MS = 60 * 60_000;

interface AutoSequence {
  id: string;
  account_id: string;
  created_by: string | null;
  entry_filter: unknown;
  daily_enroll_cap: number;
  steps: { position: number; wait_days: number }[];
}

type FilterableQuery<Q> = Parameters<typeof applyCompanyFilter>[0] & Q;

/**
 * Empresas que entrarían: sin trabajar, sin secuencia previa y con correo
 * verificado. Lo usan el cron y el contador del editor (mismo criterio).
 */
export function applyEntryRules<Q>(query: Q, entry: EntryFilter): Q {
  const q = applyCompanyFilter(query as FilterableQuery<Q>, parseCompanyFilter({ ...entry, etapa: "nuevo", correo: "1", secuencia: "ninguna" }));
  return q as Q;
}

export async function runAutoEnroll(
  admin: SupabaseClient,
  opts: { testMode: boolean },
  now = new Date(),
): Promise<{ enrolled: number; reason?: string }> {
  // En modo prueba los correos no llegan a la empresa: inscribirlas solas
  // gastaría la lista real sin haberle escrito a nadie.
  if (opts.testMode) return { enrolled: 0, reason: "modo_prueba" };
  if (!inSendWindow(now)) return { enrolled: 0, reason: "fuera_de_horario" };
  const before = new Date(now.getTime() - EVERY_MS).toISOString();
  const { data, error } = await admin
    .from("email_sequences")
    .select("id, account_id, created_by, entry_filter, daily_enroll_cap, steps:sequence_steps(position, wait_days)")
    .eq("active", true)
    .eq("trigger_type", "auto")
    .or(`last_auto_enroll_at.is.null,last_auto_enroll_at.lt.${before}`);
  if (error) throw error;

  let enrolled = 0;
  for (const seq of (data ?? []) as unknown as AutoSequence[]) {
    const first = [...seq.steps].sort((a, b) => a.position - b.position)[0];
    if (!first) continue;
    await admin.from("email_sequences").update({ last_auto_enroll_at: now.toISOString() }).eq("id", seq.id);
    const { count, error: countErr } = await admin
      .from("outreach_enrollments")
      .select("id", { count: "exact", head: true })
      .eq("sequence_id", seq.id)
      .eq("source", "auto")
      .gte("created_at", startOfArgentinaDayIso(now));
    if (countErr) throw countErr;
    const left = seq.daily_enroll_cap - (count ?? 0);
    if (left <= 0) continue;

    const base = admin.from("companies").select(CANDIDATE_COLUMNS).eq("account_id", seq.account_id);
    const { data: companies, error: listErr } = await applyEntryRules(base, parseEntryFilter(seq.entry_filter))
      .order("priority", { ascending: false })
      .limit(left);
    if (listErr) throw listErr;
    const r = await enrollCompanies(
      admin,
      {
        accountId: seq.account_id,
        sequenceId: seq.id,
        firstWaitDays: first.wait_days,
        companies: (companies ?? []) as unknown as Candidate[],
        source: "auto",
        enrolledBy: (c) => c.assigned_agent_id ?? seq.created_by,
      },
      now,
    );
    enrolled += r.enrolled;
  }
  return { enrolled };
}
