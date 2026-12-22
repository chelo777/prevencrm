// POST /api/account/landing-config/check — Admin+.
//
// Corre las comprobaciones de servidor sobre la configuración GUARDADA (la
// que ve la landing) y arma el enlace de la prueba en vivo.

import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/automations/admin-client";
import { runLandingChecks } from "@/lib/landing/checks";
import {
  isMissingLandingTable,
  landingAccountId,
  landingOrigins,
  loadLandingConfig,
  MISSING_LANDING_TABLE,
} from "@/lib/landing/store";
import { createTestToken, landingTestSecret } from "@/lib/landing/test-token";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  try {
    const ctx = await requireRole("admin");
    // Cada corrida sale a Meta y a Google: tope propio, más bajo que el general.
    const limit = checkRateLimit(`admin:landing-check:${ctx.userId}`, { limit: 12, windowMs: 60_000 });
    if (!limit.success) return rateLimitResponse(limit);

    const admin = supabaseAdmin();
    const origin = landingOrigins()[0];
    if (!origin) return NextResponse.json({ error: "No hay un sitio configurado." }, { status: 503 });

    const [stored, ownerAccount] = await Promise.all([
      loadLandingConfig(admin, ctx.accountId),
      landingAccountId(admin),
    ]);
    const checks = await runLandingChecks(stored.config, {
      origin,
      // El token propio del píxel de la landing primero; los otros dos son de
      // los formularios y pueden no tener acceso a este píxel.
      metaToken:
        process.env.META_LANDING_CAPI_ACCESS_TOKEN ||
        process.env.META_CAPI_ACCESS_TOKEN ||
        process.env.META_LEADS_ACCESS_TOKEN ||
        null,
    });

    // La prueba en vivo solo tiene sentido si la landing lee ESTA cuenta y ya
    // hay una fila donde guardar el resultado.
    const secret = landingTestSecret();
    const liveTestUrl =
      secret && stored.saved && ownerAccount === ctx.accountId
        ? `${origin}/?lp_test=${createTestToken(ctx.accountId, secret)}`
        : null;

    return NextResponse.json({ checks, liveTestUrl, checkedAt: new Date().toISOString() });
  } catch (err) {
    if (isMissingLandingTable(err)) {
      return NextResponse.json({ error: MISSING_LANDING_TABLE }, { status: 503 });
    }
    return toErrorResponse(err);
  }
}
