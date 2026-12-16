import { NextResponse } from "next/server";
import { toErrorResponse } from "@/lib/auth/account";
import { logCompanyActivity, requireProspecting } from "@/lib/prospecting/access";

export const runtime = "nodejs";

const KINDS = { call: "company_call", email_draft: "company_email_draft", whatsapp: "company_whatsapp" } as const;

// Traza de un contacto manual (llamar / abrir borrador de correo / WhatsApp),
// como /api/leads/contacted. Si la empresa estaba "nueva", pasa a "contactada"
// con seguimiento a 3 días.
export async function POST(req: Request) {
  try {
    const ctx = await requireProspecting("agent");
    const body = (await req.json().catch(() => null)) as { companyId?: unknown; kind?: unknown } | null;
    const companyId = body?.companyId;
    const kind = body?.kind;
    if (typeof companyId !== "string" || typeof kind !== "string" || !(kind in KINDS)) {
      return NextResponse.json({ error: "companyId y kind (call|email_draft|whatsapp) son requeridos" }, { status: 400 });
    }

    const { data: visible } = await ctx.supabase
      .from("companies").select("id").eq("id", companyId).eq("account_id", ctx.accountId).maybeSingle();
    if (!visible) return NextResponse.json({ error: "Empresa inexistente o sin permiso" }, { status: 403 });

    await ctx.supabase
      .from("companies")
      .update({ stage: "contactado", next_followup_at: new Date(Date.now() + 3 * 86400_000).toISOString() })
      .eq("id", companyId)
      .eq("account_id", ctx.accountId)
      .eq("stage", "nuevo");

    await logCompanyActivity(ctx, companyId, KINDS[kind as keyof typeof KINDS]);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
