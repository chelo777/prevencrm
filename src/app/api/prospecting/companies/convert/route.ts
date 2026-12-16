import { NextResponse } from "next/server";
import { toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/automations/admin-client";
import { logCompanyActivity, requireProspecting } from "@/lib/prospecting/access";
import { ConvertConflictError, convertCompany, type ConvertibleCompany } from "@/lib/prospecting/convert";

export const runtime = "nodejs";

// "Convertir en oportunidad": contacto + deal en el embudo Corporativo.
// El permiso se valida leyendo la empresa BAJO RLS; la creación corre con
// service role (puede tener que crear el embudo). Idempotente.
export async function POST(req: Request) {
  try {
    const ctx = await requireProspecting("agent");
    const body = (await req.json().catch(() => null)) as { companyId?: unknown } | null;
    const companyId = body?.companyId;
    if (typeof companyId !== "string") {
      return NextResponse.json({ error: "companyId es requerido" }, { status: 400 });
    }

    const { data: company } = await ctx.supabase
      .from("companies")
      .select("id, name, phone_e164, best_email, deal_id, contact_id, assigned_agent_id, stage")
      .eq("id", companyId)
      .eq("account_id", ctx.accountId)
      .maybeSingle();
    if (!company) return NextResponse.json({ error: "Empresa inexistente o sin permiso" }, { status: 403 });

    let result;
    try {
      result = await convertCompany(supabaseAdmin(), ctx.accountId, ctx.userId, company as ConvertibleCompany, {
        isAdmin: ctx.role === "admin" || ctx.role === "owner",
      });
    } catch (e) {
      if (e instanceof ConvertConflictError) return NextResponse.json({ error: e.message }, { status: 409 });
      throw e;
    }
    if (result.created) {
      await logCompanyActivity(ctx, companyId, "company_converted", {}, result.dealId);
    }
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return toErrorResponse(err);
  }
}
