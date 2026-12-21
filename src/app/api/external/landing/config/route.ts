// GET /api/external/landing/config — pública.
//
// La landing la lee al cargar para saber qué herramientas de medición
// encender y con qué ID. Solo devuelve identificadores que igual quedan a la
// vista en el HTML de cualquier sitio; nada del CRM.
//
// Nunca falla: ante cualquier problema devuelve la configuración de siempre,
// para que un error del CRM no deje a la web sin medir.

import { NextResponse } from "next/server";

import { supabaseAdmin } from "@/lib/automations/admin-client";
import { toPublicConfig } from "@/lib/landing/config";
import { landingOrigins, loadPublicLandingConfig } from "@/lib/landing/store";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get("origin");
  const headers: Record<string, string> = { Vary: "Origin" };
  if (origin && landingOrigins().includes(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Methods"] = "GET, OPTIONS";
  }
  return headers;
}

export async function OPTIONS(request: Request) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(request) });
}

export async function GET(request: Request) {
  const headers = corsHeaders(request);
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
  const limit = checkRateLimit(`landing-config:${ip}`, { limit: 120, windowMs: 60_000 });
  if (!limit.success) {
    const res = rateLimitResponse(limit);
    for (const [k, v] of Object.entries(headers)) res.headers.set(k, v);
    return res;
  }

  const config = await loadPublicLandingConfig(supabaseAdmin());
  return NextResponse.json(toPublicConfig(config), {
    status: 200,
    // Un minuto: un cambio en el panel llega rápido sin pedirlo en cada clic.
    headers: { ...headers, "Cache-Control": "public, max-age=60" },
  });
}
