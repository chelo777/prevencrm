import { NextResponse } from "next/server";
import { toErrorResponse } from "@/lib/auth/account";
import { logCompanyActivity, requireProspecting } from "@/lib/prospecting/access";

export const runtime = "nodejs";

const MAX_IDS = 500;

// Asignar empresas a un asesor (o liberarlas con agentId null). Solo admin.
export async function POST(req: Request) {
  try {
    const ctx = await requireProspecting("admin");
    const body = (await req.json().catch(() => null)) as { companyIds?: unknown; agentId?: unknown } | null;
    const ids = Array.isArray(body?.companyIds)
      ? body.companyIds.filter((x): x is string => typeof x === "string")
      : [];
    const agentId = body?.agentId === null ? null : typeof body?.agentId === "string" ? body.agentId : undefined;
    if (ids.length === 0 || ids.length > MAX_IDS || agentId === undefined) {
      return NextResponse.json({ error: `companyIds (1–${MAX_IDS}) y agentId son requeridos` }, { status: 400 });
    }

    if (agentId) {
      const { data: member } = await ctx.supabase
        .from("profiles").select("user_id").eq("user_id", agentId).eq("account_id", ctx.accountId).maybeSingle();
      if (!member) return NextResponse.json({ error: "El asesor no es miembro de la cuenta" }, { status: 400 });
    }

    const { data, error } = await ctx.supabase
      .from("companies")
      .update({ assigned_agent_id: agentId })
      .in("id", ids)
      .eq("account_id", ctx.accountId)
      .select("id");
    if (error) {
      console.error("[prospecting] assign:", error);
      return NextResponse.json({ error: "No se pudo completar la operación" }, { status: 400 });
    }

    for (const row of data ?? []) {
      await logCompanyActivity(ctx, row.id as string, "company_assigned", { agent_id: agentId });
    }
    return NextResponse.json({ ok: true, affected: data?.length ?? 0 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
