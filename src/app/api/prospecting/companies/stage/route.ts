import { NextResponse } from "next/server";
import { toErrorResponse } from "@/lib/auth/account";
import { logCompanyActivity, requireProspecting } from "@/lib/prospecting/access";
import { followupForStage, isCompanyStage } from "@/lib/prospecting/stages";

export const runtime = "nodejs";

// Cambio de etapa de una empresa. Endpoint durable (lo llama durablePost):
// idempotente, bajo RLS (un asesor solo puede las asignadas a él) y con
// 0 filas = 403 para que el cliente revierta.
export async function POST(req: Request) {
  try {
    const ctx = await requireProspecting("agent");
    const body = (await req.json().catch(() => null)) as { companyId?: unknown; stage?: unknown } | null;
    const companyId = body?.companyId;
    const stage = body?.stage;
    if (typeof companyId !== "string" || !isCompanyStage(stage)) {
      return NextResponse.json({ error: "companyId y una etapa válida son requeridos" }, { status: 400 });
    }

    const patch: Record<string, unknown> = { stage };
    const followup = followupForStage(stage);
    if (followup !== undefined) patch.next_followup_at = followup;

    const { data, error } = await ctx.supabase
      .from("companies")
      .update(patch)
      .eq("id", companyId)
      .eq("account_id", ctx.accountId)
      .select("id, stage, next_followup_at");
    if (error) {
      console.error("[prospecting] stage:", error);
      return NextResponse.json({ error: "No se pudo completar la operación" }, { status: 400 });
    }
    if (!data || data.length === 0) {
      return NextResponse.json({ error: "No se pudo cambiar la etapa (sin permiso o empresa inexistente)" }, { status: 403 });
    }
    await logCompanyActivity(ctx, companyId, "company_stage_change", { stage });
    return NextResponse.json({ ok: true, company: data[0] });
  } catch (err) {
    return toErrorResponse(err);
  }
}
