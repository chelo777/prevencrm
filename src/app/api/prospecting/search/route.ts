import { NextResponse } from "next/server";
import { toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/automations/admin-client";
import { requireProspecting } from "@/lib/prospecting/access";
import { canSpend, dailyCapUsd, microToUsd, usdToMicro } from "@/lib/prospecting/budget";
import { mapPlacesResponse } from "@/lib/prospecting/maps";
import { insertCompanies, spentTodayMicro } from "@/lib/prospecting/repository";
import { TREG_ENDPOINTS, tregFromEnv } from "@/lib/prospecting/treg";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_LEN = 80;
const SEARCH_MAX_COST_USD = 0.02;
const RATE_MAX = 5;
const RATE_WINDOW_MS = 60_000;

function clean(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.replace(/\s+/g, " ").trim();
  return t && t.length <= MAX_LEN ? t : null;
}

// Búsqueda "rubro en zona" en Google Maps vía treg. Las empresas nuevas
// entran como `pending` y el cron /api/prospecting/enrich las completa.
// Si busca un asesor, quedan asignadas a él (si no, no las vería: RLS 057).
export async function POST(req: Request) {
  try {
    const ctx = await requireProspecting("agent");
    const body = (await req.json().catch(() => null)) as { rubro?: unknown; zona?: unknown } | null;
    const rubro = clean(body?.rubro);
    const zona = clean(body?.zona);
    if (!rubro || !zona) {
      return NextResponse.json({ error: `Completá rubro y zona (hasta ${MAX_LEN} caracteres).` }, { status: 400 });
    }

    const admin = supabaseAdmin();

    // Límite por usuario: corta ráfagas (doble clic, scripts) antes de gastar.
    const since = new Date(Date.now() - RATE_WINDOW_MS).toISOString();
    const { count: recent } = await admin
      .from("prospect_searches")
      .select("id", { count: "exact", head: true })
      .eq("account_id", ctx.accountId)
      .eq("created_by", ctx.userId)
      .gte("created_at", since);
    if ((recent ?? 0) >= RATE_MAX) {
      return NextResponse.json({ error: "Demasiadas búsquedas seguidas. Esperá un minuto." }, { status: 429 });
    }

    const cap = dailyCapUsd();
    const spent = await spentTodayMicro(admin, ctx.accountId);
    if (!canSpend(spent, cap, usdToMicro(SEARCH_MAX_COST_USD))) {
      return NextResponse.json(
        { error: `Se llegó al tope de gasto del día en treg (US$ ${cap.toFixed(2)}). Mañana se puede seguir.` },
        { status: 429 },
      );
    }

    // Reserva el costo máximo ANTES de llamar: búsquedas en paralelo ya lo
    // ven en el tope. Después se ajusta al costo real que informa treg.
    const { data: reservation, error: rErr } = await admin
      .from("prospect_treg_calls")
      .insert({ account_id: ctx.accountId, endpoint: TREG_ENDPOINTS.maps, cost_micro: usdToMicro(SEARCH_MAX_COST_USD), ok: false })
      .select("id")
      .single();
    if (rErr) throw rErr;

    const query = `${rubro} en ${zona}`;
    const res = await tregFromEnv().call(
      TREG_ENDPOINTS.maps,
      { q: query, country: "ar", language: "es" },
      { maxCostUsd: SEARCH_MAX_COST_USD },
    );

    // El costo real se registra antes de cualquier otra escritura que pueda fallar.
    await admin
      .from("prospect_treg_calls")
      .update({ cost_micro: res.costMicro, ok: res.ok, call_id: res.ok ? res.callId : null })
      .eq("id", reservation.id);

    if (!res.ok) {
      const status = res.code === "no_balance" ? 402 : res.code === "not_configured" ? 503 : 502;
      return NextResponse.json({ error: res.message }, { status });
    }

    const drafts = mapPlacesResponse(res.data);
    const { data: search, error: sErr } = await admin
      .from("prospect_searches")
      .insert({
        account_id: ctx.accountId,
        created_by: ctx.userId,
        query,
        rubro,
        zona,
        found: drafts.length,
        cost_micro: res.costMicro,
      })
      .select("id")
      .single();
    if (sErr) throw sErr;
    await admin.from("prospect_treg_calls").update({ search_id: search.id }).eq("id", reservation.id);

    const assignedTo = ctx.role === "agent" ? ctx.userId : null;
    const result = await insertCompanies(admin, ctx.accountId, search.id as string, assignedTo, drafts);

    await admin
      .from("prospect_searches")
      .update({ inserted: result.inserted, duplicates: result.duplicates })
      .eq("id", search.id);

    return NextResponse.json({
      found: drafts.length,
      inserted: result.inserted,
      duplicates: result.duplicates,
      costUsd: microToUsd(res.costMicro),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
