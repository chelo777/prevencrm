import { NextResponse } from "next/server";
import { applyUnsubscribe } from "@/lib/outreach/unsubscribe-apply";

export const runtime = "nodejs";

// Baja en un clic (RFC 8058): Gmail/Outlook mandan POST con
// "List-Unsubscribe=One-Click" a esta URL. Público, sin login; la firma
// del token impide dar de baja a otros. Idempotente.
export async function POST(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const r = await applyUnsubscribe(token);
  if (!r.ok) return NextResponse.json({ error: "Enlace inválido" }, { status: 400 });
  return NextResponse.json({ ok: true });
}

// Un GET (p. ej. alguien que pega la URL) lleva a la página de confirmación:
// un GET nunca da de baja, porque los antivirus de correo abren los enlaces.
export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return NextResponse.redirect(new URL(`/baja/${encodeURIComponent(token)}`, req.url), 303);
}
