import { NextResponse } from "next/server";
import { toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/automations/admin-client";
import { validateSequence } from "@/lib/outreach/sequence-model";
import { requireProspecting } from "@/lib/prospecting/access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Lista corta para elegir secuencia (cualquier miembro con el módulo).
export async function GET() {
  try {
    const ctx = await requireProspecting("agent");
    const { data, error } = await ctx.supabase
      .from("email_sequences")
      .select("id, name, active, created_at")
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

// Crear o editar una secuencia completa (solo admin). Pasos y datos se
// guardan en una transacción (save_email_sequence, migración 064).
export async function POST(req: Request) {
  try {
    const ctx = await requireProspecting("admin");
    const b = (await req.json().catch(() => null)) as { id?: unknown } | null;
    const v = validateSequence(b);
    if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });
    const { steps, ...meta } = v.value;
    const { data, error } = await supabaseAdmin().rpc("save_email_sequence", {
      p_account: ctx.accountId,
      p_id: typeof b?.id === "string" ? b.id : null,
      p_user: ctx.userId,
      p_meta: meta,
      p_steps: steps,
    });
    if (error) throw error;
    if (!data) return NextResponse.json({ error: "Secuencia inexistente" }, { status: 404 });
    return NextResponse.json({ ok: true, id: data });
  } catch (err) {
    return toErrorResponse(err);
  }
}

// Activar o pausar sin abrir el editor (solo admin).
export async function PATCH(req: Request) {
  try {
    const ctx = await requireProspecting("admin");
    const b = (await req.json().catch(() => null)) as { id?: unknown; active?: unknown } | null;
    if (typeof b?.id !== "string" || typeof b.active !== "boolean") {
      return NextResponse.json({ error: "Faltan datos" }, { status: 400 });
    }
    const { data, error } = await supabaseAdmin()
      .from("email_sequences")
      .update({ active: b.active, updated_at: new Date().toISOString() })
      .eq("id", b.id)
      .eq("account_id", ctx.accountId)
      .select("id");
    if (error) throw error;
    if (!data?.length) return NextResponse.json({ error: "Secuencia inexistente" }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
