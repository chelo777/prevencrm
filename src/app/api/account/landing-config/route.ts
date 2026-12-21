// /api/account/landing-config
//
//   GET — configuración de medición de la landing + última prueba. Admin+.
//   PUT — guardarla.                                               Admin+.
//
// La tabla no tiene policies de escritura: se guarda con service role después
// de exigir el rol acá.

import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/automations/admin-client";
import { parseLandingConfig } from "@/lib/landing/config";
import {
  isMissingLandingTable,
  landingAccountId,
  landingOrigins,
  loadLandingConfig,
  MISSING_LANDING_TABLE,
  saveLandingConfig,
} from "@/lib/landing/store";
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const ctx = await requireRole("admin");
    const admin = supabaseAdmin();
    const [stored, ownerAccount] = await Promise.all([
      loadLandingConfig(admin, ctx.accountId),
      landingAccountId(admin),
    ]);
    return NextResponse.json({
      ...stored,
      siteUrl: landingOrigins()[0] ?? null,
      // La landing lee la configuración de UNA cuenta (la de su fuente de leads).
      servesLanding: ownerAccount === ctx.accountId,
    });
  } catch (err) {
    if (isMissingLandingTable(err)) {
      return NextResponse.json({ error: MISSING_LANDING_TABLE }, { status: 503 });
    }
    return toErrorResponse(err);
  }
}

export async function PUT(request: Request) {
  try {
    const ctx = await requireRole("admin");
    const limit = checkRateLimit(`admin:landing-config:${ctx.userId}`, RATE_LIMITS.adminAction);
    if (!limit.success) return rateLimitResponse(limit);

    const body = await request.json().catch(() => null);
    const parsed = parseLandingConfig(body);
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.message, field: parsed.field }, { status: 400 });
    }
    await saveLandingConfig(supabaseAdmin(), ctx.accountId, ctx.userId, parsed.config);
    return NextResponse.json({ ok: true, config: parsed.config });
  } catch (err) {
    if (isMissingLandingTable(err)) {
      return NextResponse.json({ error: MISSING_LANDING_TABLE }, { status: 503 });
    }
    return toErrorResponse(err);
  }
}
