import { NextResponse } from "next/server";
import { toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/automations/admin-client";
import { logCompanyActivity, requireProspecting } from "@/lib/prospecting/access";

export const runtime = "nodejs";

// Detener la secuencia de una empresa (no se mandan más correos).
// Idempotente; el permiso se valida leyendo la empresa bajo RLS.
export async function POST(req: Request) {
  try {
    const ctx = await requireProspecting("agent");
    const b = (await req.json().catch(() => null)) as { companyId?: unknown } | null;
    const companyId = typeof b?.companyId === "string" ? b.companyId : null;
    if (!companyId) return NextResponse.json({ error: "companyId es requerido" }, { status: 400 });
    const { data: company } = await ctx.supabase
      .from("companies")
      .select("id")
      .eq("id", companyId)
      .eq("account_id", ctx.accountId)
      .maybeSingle();
    if (!company) return NextResponse.json({ error: "Empresa inexistente o sin permiso" }, { status: 403 });

    const { data, error } = await supabaseAdmin()
      .from("outreach_enrollments")
      .update({ status: "stopped", stop_reason: "detenida_a_mano", next_send_at: null, updated_at: new Date().toISOString() })
      .eq("company_id", companyId)
      .eq("status", "active")
      .select("id");
    if (error) throw error;
    if (data?.length) await logCompanyActivity(ctx, companyId, "company_sequence_stopped", {});
    return NextResponse.json({ ok: true, stopped: data?.length ?? 0 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
