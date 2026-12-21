// POST /api/external/landing/test-report — pública, con token firmado.
//
// La landing, abierta desde el panel con ?lp_test=<token>, informa qué
// herramientas cargaron en ese navegador. El token (HMAC, 15 min) dice de qué
// cuenta es la prueba: sin él nadie puede escribir resultados.

import { NextResponse } from "next/server";

import { supabaseAdmin } from "@/lib/automations/admin-client";
import { parseLiveTestReport } from "@/lib/landing/config";
import { landingOrigins, saveLiveTest } from "@/lib/landing/store";
import { landingTestSecret, verifyTestToken } from "@/lib/landing/test-token";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY = 2_000;

function corsHeaders(request: Request): Record<string, string> | null {
  const origin = request.headers.get("origin");
  if (!origin || !landingOrigins().includes(origin)) return null;
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    Vary: "Origin",
  };
}

export async function OPTIONS(request: Request) {
  const headers = corsHeaders(request);
  return new NextResponse(null, { status: headers ? 204 : 403, headers: headers ?? {} });
}

export async function POST(request: Request) {
  const headers = corsHeaders(request);
  if (!headers) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const reply = (body: object, status: number) => NextResponse.json(body, { status, headers });

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
  const limit = checkRateLimit(`landing-test:${ip}`, { limit: 20, windowMs: 10 * 60_000 });
  if (!limit.success) {
    const res = rateLimitResponse(limit);
    for (const [k, v] of Object.entries(headers)) res.headers.set(k, v);
    return res;
  }

  const raw = await request.text();
  if (raw.length > MAX_BODY) return reply({ error: "too large" }, 413);
  let body: { token?: unknown; report?: unknown } | null;
  try {
    body = JSON.parse(raw);
  } catch {
    return reply({ error: "invalid json" }, 400);
  }

  const secret = landingTestSecret();
  const accountId = secret ? verifyTestToken(body?.token, secret) : null;
  if (!accountId) return reply({ error: "invalid token" }, 401);

  const report = parseLiveTestReport(body?.report);
  if (!report) return reply({ error: "invalid report" }, 400);

  try {
    const saved = await saveLiveTest(supabaseAdmin(), accountId, report);
    return saved ? reply({ ok: true }, 200) : reply({ error: "not configured" }, 409);
  } catch (err) {
    console.error("[landing/test-report] no se pudo guardar:", err instanceof Error ? err.message : "error");
    return reply({ error: "could not save" }, 500);
  }
}
