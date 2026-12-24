import { NextResponse } from "next/server";
import { toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/automations/admin-client";
import { emailStyleError, parseEmailStyle } from "@/lib/outreach/email-style";
import { requireProspecting } from "@/lib/prospecting/access";

export const runtime = "nodejs";

// Guardar el diseño de los correos de la cuenta (solo admin).
export async function POST(req: Request) {
  try {
    const ctx = await requireProspecting("admin");
    const body = await req.json().catch(() => null);
    const problem = emailStyleError(body);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });
    const config = parseEmailStyle(body);
    const { error } = await supabaseAdmin()
      .from("outreach_email_settings")
      .upsert({ account_id: ctx.accountId, config, updated_at: new Date().toISOString(), updated_by: ctx.userId }, { onConflict: "account_id" });
    if (error) throw error;
    return NextResponse.json({ ok: true, config });
  } catch (err) {
    return toErrorResponse(err);
  }
}
