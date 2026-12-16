import { NextResponse } from "next/server";
import { toErrorResponse } from "@/lib/auth/account";
import { requireProspecting } from "@/lib/prospecting/access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const COMPANY_COLUMNS =
  "id, name, category, industry, address, city, province, phone_e164, phone_valid, website, domain, rating, reviews, is_claimed, whatsapp_public, employees_est, employees_source, linkedin_url, best_email, best_email_status, priority, stage, assigned_agent_id, next_followup_at, enrich_status, deal_id, created_at";

// Ficha de una empresa: datos, correos, notas e historial. Todo bajo RLS.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireProspecting("agent");
    const { id } = await params;

    const { data: company, error } = await ctx.supabase
      .from("companies").select(COMPANY_COLUMNS).eq("id", id).eq("account_id", ctx.accountId).maybeSingle();
    if (error) {
      console.error("[prospecting] [id]:", error);
      return NextResponse.json({ error: "No se pudo completar la operación" }, { status: 400 });
    }
    if (!company) return NextResponse.json({ error: "Empresa inexistente o sin permiso" }, { status: 404 });

    const [emails, notes, history] = await Promise.all([
      ctx.supabase
        .from("company_emails")
        .select("id, email, kind, verify_status, source")
        .eq("company_id", id)
        .order("created_at", { ascending: true }),
      ctx.supabase
        .from("company_notes")
        .select("id, body, created_at, user_id")
        .eq("company_id", id)
        .order("created_at", { ascending: false })
        .limit(50),
      ctx.supabase
        .from("activity_log")
        .select("id, action, meta, created_at, user_id")
        .eq("company_id", id)
        .order("created_at", { ascending: false })
        .limit(30),
    ]);

    return NextResponse.json({
      company,
      emails: emails.data ?? [],
      notes: notes.data ?? [],
      history: history.data ?? [],
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
