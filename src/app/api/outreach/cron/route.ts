import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/automations/admin-client";
import { outreachConfig } from "@/lib/outreach/config";
import { secretMatches } from "@/lib/outreach/cron-secret";
import { runInboxCycle } from "@/lib/outreach/inbox-cycle";
import { runSendCycle } from "@/lib/outreach/send-cycle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Cron de correos de prospección (cada 5 min): primero lee respuestas
 * (así una empresa que contestó no recibe el recordatorio), después envía
 * como mucho un correo. Protegido por OUTREACH_CRON_SECRET, propio: manda
 * correos en nombre de la empresa y no debe poder dispararlo otro secreto.
 */
export async function GET(request: Request) {
  const expected = process.env.OUTREACH_CRON_SECRET;
  if (!expected) return NextResponse.json({ error: "cron not configured" }, { status: 503 });
  if (!secretMatches(request.headers.get("x-cron-secret"), expected)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const cfg = outreachConfig();
  if (!cfg) return NextResponse.json({ skipped: "OUTREACH_SMTP_USER / OUTREACH_SMTP_APP_PASSWORD no configurados" });

  const admin = supabaseAdmin();
  let inbox: unknown = null;
  try {
    inbox = await runInboxCycle(admin, cfg);
  } catch (err) {
    console.error("[outreach/cron] lectura de respuestas:", err);
    inbox = { error: "no se pudo leer la casilla" };
  }
  let send: unknown = null;
  try {
    send = await runSendCycle(admin, cfg);
  } catch (err) {
    console.error("[outreach/cron] envío:", err);
    send = { error: "falló el envío" };
  }
  return NextResponse.json({ testMode: cfg.testMode, inbox, send });
}
