import { NextResponse } from "next/server";
import { toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/automations/admin-client";
import { CANDIDATE_COLUMNS, enrollCompanies, type Candidate } from "@/lib/outreach/enroll-core";
import { requireProspecting } from "@/lib/prospecting/access";
import { applyCompanyFilter, parseCompanyFilter, scopeCompanyFilterToRole } from "@/lib/prospecting/company-filter";

export const runtime = "nodejs";

const MAX_PER_REQUEST = 300;

/**
 * Inscribe empresas en una secuencia. Por ids (ficha: una, con correo
 * elegido a mano) o por el filtro de /empresas (masivo: solo correo
 * verificado). Las empresas se leen BAJO RLS: un asesor solo inscribe las
 * suyas. Idempotente: el índice único impide dos inscripciones vivas.
 */
export async function POST(req: Request) {
  try {
    const ctx = await requireProspecting("agent");
    const b = (await req.json().catch(() => null)) as {
      sequenceId?: unknown;
      companyIds?: unknown;
      filter?: unknown;
      email?: unknown;
    } | null;
    const sequenceId = typeof b?.sequenceId === "string" ? b.sequenceId : null;
    if (!sequenceId) return NextResponse.json({ error: "Elegí una secuencia" }, { status: 400 });

    const { data: seq } = await ctx.supabase
      .from("email_sequences")
      .select("id, active, steps:sequence_steps(position, wait_days)")
      .eq("id", sequenceId)
      .eq("account_id", ctx.accountId)
      .maybeSingle();
    const steps = ((seq?.steps ?? []) as { position: number; wait_days: number }[]).sort((a, z) => a.position - z.position);
    if (!seq || steps.length === 0) return NextResponse.json({ error: "Secuencia inexistente o sin pasos" }, { status: 400 });
    if (!seq.active) return NextResponse.json({ error: "La secuencia está pausada" }, { status: 400 });

    let q = ctx.supabase.from("companies").select(CANDIDATE_COLUMNS).eq("account_id", ctx.accountId);
    const ids = Array.isArray(b?.companyIds) ? (b.companyIds as unknown[]).filter((x): x is string => typeof x === "string") : null;
    if (ids && ids.length > 0) {
      q = q.in("id", ids.slice(0, MAX_PER_REQUEST));
    } else if (b?.filter && typeof b.filter === "object") {
      const raw = Object.fromEntries(Object.entries(b.filter as Record<string, unknown>).filter(([, v]) => typeof v === "string")) as Record<string, string>;
      const filter = scopeCompanyFilterToRole(parseCompanyFilter(raw), ctx.role, ctx.userId);
      q = applyCompanyFilter(q, filter).not("best_email", "is", null).eq("best_email_status", "valid");
    } else {
      return NextResponse.json({ error: "Faltan empresas" }, { status: 400 });
    }
    const { data: companies, error } = await q.order("priority", { ascending: false }).limit(MAX_PER_REQUEST);
    if (error) {
      console.error("[outreach] enroll:", error);
      return NextResponse.json({ error: "No se pudo completar la operación" }, { status: 400 });
    }
    const explicitEmail = typeof b?.email === "string" ? b.email.trim().toLowerCase() : null;
    const r = await enrollCompanies(supabaseAdmin(), {
      accountId: ctx.accountId,
      sequenceId,
      firstWaitDays: steps[0].wait_days,
      companies: (companies ?? []) as unknown as Candidate[],
      explicitEmail,
      source: "manual",
      enrolledBy: () => ctx.userId,
    });
    return NextResponse.json({ ok: true, ...r });
  } catch (err) {
    return toErrorResponse(err);
  }
}
