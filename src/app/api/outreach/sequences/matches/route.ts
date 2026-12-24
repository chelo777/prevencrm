import { NextResponse } from "next/server";
import { toErrorResponse } from "@/lib/auth/account";
import { applyEntryRules } from "@/lib/outreach/auto-enroll";
import { parseEntryFilter } from "@/lib/outreach/sequence-model";
import { requireProspecting } from "@/lib/prospecting/access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Cuántas empresas cumplen hoy el filtro de inicio automático (solo el número).
export async function GET(req: Request) {
  try {
    const ctx = await requireProspecting("admin");
    const entry = parseEntryFilter(Object.fromEntries(new URL(req.url).searchParams));
    const base = ctx.supabase.from("companies").select("id", { count: "exact", head: true }).eq("account_id", ctx.accountId);
    const { count, error } = await applyEntryRules(base, entry);
    if (error) throw error;
    return NextResponse.json({ count: count ?? 0 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
