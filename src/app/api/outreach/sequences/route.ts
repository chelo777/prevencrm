import { NextResponse } from "next/server";
import { ForbiddenError, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/automations/admin-client";
import { requireProspecting } from "@/lib/prospecting/access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_STEPS = 6;

// Lista de secuencias con sus pasos (cualquier miembro con el módulo).
export async function GET() {
  try {
    const ctx = await requireProspecting("agent");
    const { data, error } = await ctx.supabase
      .from("email_sequences")
      .select("id, name, active, created_at, steps:sequence_steps(position, wait_days, subject, body)")
      .eq("account_id", ctx.accountId)
      .order("created_at", { ascending: true });
    if (error) {
      console.error("[outreach] sequences:", error);
      return NextResponse.json({ error: "No se pudieron cargar las secuencias" }, { status: 400 });
    }
    return NextResponse.json({ sequences: data ?? [] });
  } catch (err) {
    return toErrorResponse(err);
  }
}

interface StepIn {
  wait_days?: unknown;
  subject?: unknown;
  body?: unknown;
}

// Crear o editar una secuencia completa (solo admin). Reemplaza los pasos.
export async function POST(req: Request) {
  try {
    const ctx = await requireProspecting("admin");
    if (ctx.role !== "admin" && ctx.role !== "owner") throw new ForbiddenError("Solo un admin edita secuencias");
    const b = (await req.json().catch(() => null)) as { id?: unknown; name?: unknown; active?: unknown; steps?: unknown } | null;
    const name = typeof b?.name === "string" ? b.name.trim().slice(0, 120) : "";
    const steps = Array.isArray(b?.steps) ? (b.steps as StepIn[]) : [];
    if (!name) return NextResponse.json({ error: "Poné un nombre a la secuencia" }, { status: 400 });
    if (steps.length === 0 || steps.length > MAX_STEPS) {
      return NextResponse.json({ error: `La secuencia tiene que tener entre 1 y ${MAX_STEPS} correos` }, { status: 400 });
    }
    const clean = [] as { position: number; wait_days: number; subject: string; body: string }[];
    for (const [i, s] of steps.entries()) {
      const subject = typeof s.subject === "string" ? s.subject.replace(/[\r\n]+/g, " ").trim() : "";
      const body = typeof s.body === "string" ? s.body.trim() : "";
      const wait = Number.parseInt(String(s.wait_days ?? 0), 10);
      if (!subject || subject.length > 200) return NextResponse.json({ error: `Correo ${i + 1}: asunto vacío o muy largo` }, { status: 400 });
      if (!body || body.length > 5000) return NextResponse.json({ error: `Correo ${i + 1}: cuerpo vacío o muy largo` }, { status: 400 });
      if (!Number.isFinite(wait) || wait < 0 || wait > 60) return NextResponse.json({ error: `Correo ${i + 1}: días de espera entre 0 y 60` }, { status: 400 });
      clean.push({ position: i + 1, wait_days: i === 0 ? 0 : wait, subject, body });
    }
    const active = b?.active !== false;

    const admin = supabaseAdmin();
    let id = typeof b?.id === "string" ? b.id : null;
    if (id) {
      const { data, error } = await admin
        .from("email_sequences")
        .update({ name, active, updated_at: new Date().toISOString() })
        .eq("id", id)
        .eq("account_id", ctx.accountId)
        .select("id");
      if (error) throw error;
      if (!data?.length) return NextResponse.json({ error: "Secuencia inexistente" }, { status: 404 });
      const { error: delErr } = await admin.from("sequence_steps").delete().eq("sequence_id", id);
      if (delErr) throw delErr;
    } else {
      const { data, error } = await admin
        .from("email_sequences")
        .insert({ account_id: ctx.accountId, name, active, created_by: ctx.userId })
        .select("id")
        .single();
      if (error) throw error;
      id = data.id as string;
    }
    const { error: stepsErr } = await admin
      .from("sequence_steps")
      .insert(clean.map((s) => ({ ...s, account_id: ctx.accountId, sequence_id: id })));
    if (stepsErr) throw stepsErr;
    return NextResponse.json({ ok: true, id });
  } catch (err) {
    return toErrorResponse(err);
  }
}
