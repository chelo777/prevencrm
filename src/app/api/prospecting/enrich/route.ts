import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/automations/admin-client";
import { canSpend, dailyCapUsd, usdToMicro } from "@/lib/prospecting/budget";
import { enrichCompany } from "@/lib/prospecting/enrich";
import {
  accountsWithPending,
  claimPendingCompanies,
  releaseStaleRunning,
  saveEnrichment,
  spentTodayMicro,
} from "@/lib/prospecting/repository";
import { tregFromEnv } from "@/lib/prospecting/treg";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Empresas por cuenta y corrida. Cada una hace 1–5 llamadas a treg. */
const BATCH = 10;
/** Peor caso de una empresa: enrich 0,02 + correos 0,03 + 3 verificaciones 0,01. */
const WORST_CASE_PER_COMPANY_USD = 0.08;

/**
 * Cron de enriquecimiento de empresas (cada 5 min, mismo patrón que
 * /api/leads/sync). Protegido por `x-cron-secret` contra
 * PROSPECTING_CRON_SECRET — propio, SIN caer a los secretos de otros crons:
 * este gasta plata en treg y un secreto filtrado de otro cron no debe
 * poder dispararlo.
 * Respeta el tope de gasto diario por cuenta y frena si treg no tiene saldo.
 */
export async function GET(request: Request) {
  const expected = process.env.PROSPECTING_CRON_SECRET;
  if (!expected) return NextResponse.json({ error: "cron not configured" }, { status: 503 });
  if (!secretMatches(request.headers.get("x-cron-secret"), expected)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!process.env.TREG_TOKEN) {
    return NextResponse.json({ skipped: "TREG_TOKEN no configurado" });
  }

  const admin = supabaseAdmin();
  const treg = tregFromEnv();
  const cap = dailyCapUsd();
  const summary: Array<{ account: string; processed: number; spentMicro: number; stopped: string | null }> = [];

  let accounts: string[];
  try {
    await releaseStaleRunning(admin);
    accounts = await accountsWithPending(admin);
  } catch (err) {
    console.error("[prospecting/enrich] no se pudieron cargar las cuentas:", err);
    return NextResponse.json({ error: "could not load accounts" }, { status: 500 });
  }

  for (const accountId of accounts) {
    let processed = 0;
    let stopped: string | null = null;
    let spent = 0;
    try {
      spent = await spentTodayMicro(admin, accountId);
      if (!canSpend(spent, cap, usdToMicro(WORST_CASE_PER_COMPANY_USD))) {
        summary.push({ account: accountId, processed, spentMicro: spent, stopped: "daily_cap" });
        continue;
      }
      // Solo reclama las que entran en el margen del tope (peor caso por empresa).
      const room = Math.floor((usdToMicro(cap) - spent) / usdToMicro(WORST_CASE_PER_COMPANY_USD));
      const pending = await claimPendingCompanies(admin, accountId, Math.max(0, Math.min(BATCH, room)));
      for (const [i, company] of pending.entries()) {
        if (stopped || !canSpend(spent, cap, usdToMicro(WORST_CASE_PER_COMPANY_USD))) {
          // Devuelve a la cola las reclamadas que no se llegaron a procesar.
          const rest = pending.slice(i).map((c) => c.id);
          await admin.from("companies").update({ enrich_status: "pending" }).in("id", rest).eq("enrich_status", "running");
          stopped = stopped ?? "daily_cap";
          break;
        }
        const { data: emails } = await admin
          .from("company_emails")
          .select("email")
          .eq("company_id", company.id);
        const outcome = await enrichCompany(
          {
            name: company.name,
            domain: company.domain,
            city: company.city,
            enrichAttempts: company.enrich_attempts,
            knownEmails: (emails ?? []).map((e) => e.email as string),
          },
          treg,
        );
        await saveEnrichment(admin, company, outcome);
        spent += outcome.calls.reduce((a, c) => a + c.costMicro, 0);
        processed++;
        if (outcome.stopReason) stopped = outcome.stopReason;
      }
    } catch (err) {
      console.error(`[prospecting/enrich] cuenta ${accountId}:`, err);
      stopped = "error";
    }
    summary.push({ account: accountId, processed, spentMicro: spent, stopped });
    // Sin saldo o token inválido: es global, no tiene sentido seguir con otras cuentas.
    if (stopped === "no_balance" || stopped === "unauthorized" || stopped === "not_configured") break;
  }

  return NextResponse.json({ accounts: summary.length, summary });
}

function secretMatches(given: string | null, expected: string): boolean {
  if (!given) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}
