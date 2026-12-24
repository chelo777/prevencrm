import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { ForbiddenError, toErrorResponse } from "@/lib/auth/account";
import { outreachConfig } from "@/lib/outreach/config";
import { parseEmailStyle } from "@/lib/outreach/email-style";
import { loadEmailStyle } from "@/lib/outreach/email-style-store";
import { newMessageId, renderEmail } from "@/lib/outreach/render";
import { SendError, sendOne, smtpTransport } from "@/lib/outreach/transport";
import { requireProspecting } from "@/lib/prospecting/access";

export const runtime = "nodejs";

// "Enviar prueba" de un correo de la secuencia: SIEMPRE a la casilla de
// pruebas (OUTREACH_TEST_RECIPIENT), con datos de ejemplo o de una empresa.
// No queda registrado como envío ni dispara seguimiento. Solo admin.
export async function POST(req: Request) {
  try {
    const ctx = await requireProspecting("admin");
    if (ctx.role !== "admin" && ctx.role !== "owner") throw new ForbiddenError("Solo un admin");
    const cfg = outreachConfig();
    if (!cfg) return NextResponse.json({ error: "Falta configurar la casilla de envío (OUTREACH_SMTP_*)" }, { status: 503 });
    if (!cfg.testRecipient) return NextResponse.json({ error: "Falta OUTREACH_TEST_RECIPIENT" }, { status: 503 });

    const b = (await req.json().catch(() => null)) as { subject?: unknown; body?: unknown; companyId?: unknown; style?: unknown } | null;
    const subject = typeof b?.subject === "string" ? b.subject : "";
    const body = typeof b?.body === "string" ? b.body : "";
    if (!subject.trim() || !body.trim()) return NextResponse.json({ error: "Falta asunto o cuerpo" }, { status: 400 });

    let vars = { empresa: "Estudio Ejemplo", rubro: "Estudio contable", ciudad: "Córdoba", asesor: cfg.fromName };
    if (typeof b?.companyId === "string") {
      const { data } = await ctx.supabase
        .from("companies")
        .select("name, category, city")
        .eq("id", b.companyId)
        .eq("account_id", ctx.accountId)
        .maybeSingle();
      if (data) vars = { empresa: data.name as string, rubro: data.category as string | null ?? "", ciudad: data.city as string | null ?? "", asesor: cfg.fromName };
    }
    // Desde "Diseño del correo" llega el diseño sin guardar, para probarlo antes.
    const style = b?.style ? parseEmailStyle(b.style) : await loadEmailStyle(ctx.supabase, ctx.accountId);
    const r = renderEmail({ style, subject, body, vars, unsubscribeUrl: `${cfg.publicBaseUrl}/baja/ejemplo` });
    const t = smtpTransport(cfg);
    try {
      await sendOne(t, cfg, { to: cfg.testRecipient, subject: r.subject, text: r.text, html: r.html, messageId: newMessageId(cfg.address, randomUUID()) });
    } finally {
      t.close();
    }
    return NextResponse.json({ ok: true, to: cfg.testRecipient });
  } catch (err) {
    if (err instanceof SendError) {
      console.error("[outreach] envío de prueba:", err.message);
      return NextResponse.json({ error: err.kind === "auth" ? "Gmail rechazó la contraseña de aplicación" : "No se pudo enviar la prueba" }, { status: 502 });
    }
    return toErrorResponse(err);
  }
}
