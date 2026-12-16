import { NextResponse } from "next/server";
import { toErrorResponse } from "@/lib/auth/account";
import { logCompanyActivity, requireProspecting } from "@/lib/prospecting/access";

export const runtime = "nodejs";

const MAX_NOTE = 4000;

export async function POST(req: Request) {
  try {
    const ctx = await requireProspecting("agent");
    const body = (await req.json().catch(() => null)) as { companyId?: unknown; body?: unknown; clientId?: unknown } | null;
    const companyId = body?.companyId;
    const text = typeof body?.body === "string" ? body.body.trim() : "";
    if (typeof companyId !== "string" || !text || text.length > MAX_NOTE) {
      return NextResponse.json({ error: `La nota no puede estar vacía ni superar ${MAX_NOTE} caracteres` }, { status: 400 });
    }

    // La empresa tiene que ser visible para quien escribe (RLS de companies).
    const { data: company } = await ctx.supabase
      .from("companies").select("id").eq("id", companyId).eq("account_id", ctx.accountId).maybeSingle();
    if (!company) return NextResponse.json({ error: "Empresa inexistente o sin permiso" }, { status: 403 });

    const { data, error } = await ctx.supabase
      .from("company_notes")
      .insert({ account_id: ctx.accountId, company_id: companyId, user_id: ctx.userId, body: text })
      .select("id, body, created_at, user_id")
      .single();
    if (error) {
      console.error("[prospecting] note:", error);
      return NextResponse.json({ error: "No se pudo completar la operación" }, { status: 400 });
    }

    await logCompanyActivity(ctx, companyId, "company_note");
    return NextResponse.json({ ok: true, note: data });
  } catch (err) {
    return toErrorResponse(err);
  }
}
