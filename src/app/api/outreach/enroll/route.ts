import { NextResponse } from "next/server";
import { toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/automations/admin-client";
import { pickEmail, skipReason, type EnrollCandidate, type SkipReason } from "@/lib/outreach/enroll";
import { addDays } from "@/lib/outreach/schedule";
import { logCompanyActivity, requireProspecting } from "@/lib/prospecting/access";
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
    if (!seq || steps.length === 0) return NextResponse.json({ error: "Secuencia inexistente o sin correos" }, { status: 400 });
    if (!seq.active) return NextResponse.json({ error: "La secuencia está pausada" }, { status: 400 });

    const cols = "id, stage, deal_id, best_email, best_email_status";
    let q = ctx.supabase.from("companies").select(cols).eq("account_id", ctx.accountId);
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
    const list = (companies ?? []) as EnrollCandidate[];
    if (list.length === 0) return NextResponse.json({ ok: true, enrolled: 0, skipped: {} });

    const admin = supabaseAdmin();
    const listIds = list.map((c) => c.id);
    const explicit = typeof b?.email === "string" && list.length === 1 ? b.email.trim().toLowerCase() : null;
    const [liveRes, sentRes, emailsRes] = await Promise.all([
      admin.from("outreach_enrollments").select("company_id").in("company_id", listIds).in("status", ["active", "sending"]),
      admin.from("outreach_messages").select("company_id").in("company_id", listIds),
      explicit ? admin.from("company_emails").select("email, verify_status").eq("company_id", list[0].id) : Promise.resolve({ data: [] }),
    ]);
    const chosen = new Map<string, string | null>();
    for (const c of list) chosen.set(c.id, pickEmail(c, (emailsRes.data ?? []) as { email: string; verify_status: string }[], explicit));
    const emails = [...new Set([...chosen.values()].filter((e): e is string => Boolean(e)))];
    const { data: sup } = emails.length
      ? await admin.from("email_suppressions").select("email").eq("account_id", ctx.accountId).in("email", emails)
      : { data: [] };

    const opts = {
      live: new Set((liveRes.data ?? []).map((r) => r.company_id as string)),
      previouslyContacted: new Set((sentRes.data ?? []).map((r) => r.company_id as string)),
      suppressed: new Set((sup ?? []).map((r) => r.email as string)),
    };
    const now = new Date();
    const firstAt = addDays(now, steps[0].wait_days).toISOString();
    const skipped: Partial<Record<SkipReason, number>> = {};
    const rows = [] as Record<string, unknown>[];
    for (const c of list) {
      const email = chosen.get(c.id) ?? null;
      const why = skipReason(c, email, opts);
      if (why) {
        skipped[why] = (skipped[why] ?? 0) + 1;
        continue;
      }
      rows.push({
        account_id: ctx.accountId,
        company_id: c.id,
        sequence_id: sequenceId,
        email,
        next_step: 1,
        next_send_at: firstAt,
        status: "active",
        enrolled_by: ctx.userId,
      });
    }

    let enrolled = 0;
    // De a una: el índice único (una inscripción viva por empresa) puede
    // rechazar alguna por carrera sin tumbar el resto.
    for (const r of rows) {
      const { error: insErr } = await admin.from("outreach_enrollments").insert(r);
      if (insErr) {
        if (insErr.code === "23505") skipped.ya_en_secuencia = (skipped.ya_en_secuencia ?? 0) + 1;
        else console.error("[outreach] enroll insert:", insErr.message);
        continue;
      }
      enrolled++;
      await logCompanyActivity(ctx, r.company_id as string, "company_enrolled", { sequence_id: sequenceId, email: r.email });
    }
    return NextResponse.json({ ok: true, enrolled, skipped });
  } catch (err) {
    return toErrorResponse(err);
  }
}
