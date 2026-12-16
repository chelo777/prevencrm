import { NextResponse } from "next/server";
import { ForbiddenError, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/automations/admin-client";
import { outreachConfig } from "@/lib/outreach/config";
import { requireProspecting } from "@/lib/prospecting/access";

export const runtime = "nodejs";

// Reanudar la casilla después de una pausa automática (p. ej. Gmail rechazó
// la clave y ya se cargó una nueva). Solo admin.
export async function POST() {
  try {
    const ctx = await requireProspecting("admin");
    if (ctx.role !== "admin" && ctx.role !== "owner") throw new ForbiddenError("Solo un admin");
    const cfg = outreachConfig();
    if (!cfg) return NextResponse.json({ error: "Casilla no configurada" }, { status: 503 });
    const { error } = await supabaseAdmin()
      .from("outreach_mailbox_state")
      .update({ paused_reason: null, paused_at: null, last_send_error: null, updated_at: new Date().toISOString() })
      .eq("address", cfg.address);
    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
