import { NextResponse, after } from 'next/server';
import { supabaseAdmin } from '@/lib/automations/admin-client';
import { ingestLead } from '@/lib/leads/ingest';
import { parseLandingLead } from '@/lib/leads/landing';
import { parseWebSignals, sendWebLead } from '@/lib/leads/web-capi';
import {
  createLeadRepository,
  loadActiveMetaApiSources,
  metaSourceAsLeadSource,
} from '@/lib/leads/repository';
import { notifyNewLeads } from '@/lib/push/lead-alerts';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DEFAULT_ORIGINS =
  'https://asesoresprevencion.com.ar,https://www.asesoresprevencion.com.ar';
const MAX_BODY = 8_000;

/**
 * Recibe los pedidos de cotización de la landing.
 *
 * Es pública a propósito: cualquier clave usada desde el navegador queda a la
 * vista. La protegen el origen permitido, el límite por IP, el campo trampa y
 * la validación estricta. No devuelve datos del CRM.
 *
 * LANDING_LEAD_SOURCE_ID: fuente meta_api cuya cuenta, embudo y reparto se
 * reusan. Sin esa variable la ruta queda apagada (503).
 */
function allowedOrigins(): string[] {
  return (process.env.LANDING_ALLOWED_ORIGINS ?? DEFAULT_ORIGINS)
    .split(',')
    .map((o) => o.trim());
}

function corsHeaders(request: Request): Record<string, string> | null {
  const origin = request.headers.get('origin');
  if (!origin || !allowedOrigins().includes(origin)) return null;
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    Vary: 'Origin',
  };
}

export async function OPTIONS(request: Request) {
  const headers = corsHeaders(request);
  return new NextResponse(null, {
    status: headers ? 204 : 403,
    headers: headers ?? {},
  });
}

export async function POST(request: Request) {
  const headers = corsHeaders(request);
  if (!headers)
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const reply = (body: object, status: number) =>
    NextResponse.json(body, { status, headers });

  const ip =
    request.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown';
  const limit = checkRateLimit(`landing:${ip}`, {
    limit: 10,
    windowMs: 10 * 60_000,
  });
  if (!limit.success) {
    const res = rateLimitResponse(limit);
    for (const [k, v] of Object.entries(headers)) res.headers.set(k, v);
    return res;
  }

  const sourceId = process.env.LANDING_LEAD_SOURCE_ID;
  if (!sourceId) return reply({ error: 'not configured' }, 503);

  const raw = await request.text();
  if (raw.length > MAX_BODY) return reply({ error: 'too large' }, 413);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return reply({ error: 'invalid json' }, 400);
  }
  // Campo trampa: una persona no lo ve. Se responde OK para no avisarle al bot.
  if (
    body &&
    typeof body === 'object' &&
    (body as { website?: unknown }).website
  ) {
    return reply({ ok: true }, 200);
  }

  const parsed = parseLandingLead(body);
  if (!parsed.ok)
    return reply({ error: 'invalid field', field: parsed.field }, 400);

  const startedAt = new Date().toISOString();
  const admin = supabaseAdmin();
  let accountId: string;
  let leadId: string | null = null;
  try {
    const source = (await loadActiveMetaApiSources(admin)).find(
      (s) => s.id === sourceId
    );
    if (!source) {
      console.error(
        '[external/leads] LANDING_LEAD_SOURCE_ID no es una fuente activa'
      );
      return reply({ error: 'not configured' }, 503);
    }
    accountId = source.accountId;
    const result = await ingestLead(
      createLeadRepository(admin, metaSourceAsLeadSource(source)),
      parsed.lead,
      {
        autoAssign: source.autoAssign,
        assignmentStrategy: source.assignmentStrategy,
      }
    );
    leadId = result?.leadId ?? null;
  } catch (err) {
    // Sin datos personales en el log.
    console.error(
      '[external/leads] no se pudo guardar:',
      err instanceof Error ? err.message : 'error'
    );
    return reply({ error: 'could not save' }, 500);
  }

  // El pedido ya está guardado: se le confirma a la persona ya, y el aviso a
  // Meta y la notificación al asesor corren después de responder (after() le
  // pide al runtime que los termine). Si el aviso a Meta falla, el lead no se
  // pierde: el navegador igual manda su "Lead" por el píxel.
  const savedLeadId = leadId;
  const lead = parsed.lead;
  // Se leen ahora: los headers del pedido no se usan después de responder.
  const signals = parseWebSignals(body, request.headers, allowedOrigins());
  after(async () => {
    if (savedLeadId) {
      try {
        const { data: row } = await admin
          .from('leads')
          .select('contact_id')
          .eq('id', savedLeadId)
          .maybeSingle();
        await sendWebLead(admin, {
          accountId,
          leadId: savedLeadId,
          requestId: lead.metaLeadId.replace(/^web:/, ''),
          contact: {
            email: lead.email,
            phone: lead.phoneE164,
            name: lead.name,
            externalId: (row?.contact_id as string | null) ?? null,
            // Allowlist de ubicación, igual que capi.ts. Nada más del formulario.
            city: lead.customFields['Ciudad'] ?? null,
            zip: lead.customFields['Código Postal'] ?? null,
          },
          signals,
        });
      } catch (err) {
        console.error(
          '[external/leads] aviso a Meta falló:',
          err instanceof Error ? err.message : 'error'
        );
      }
    }

    try {
      await notifyNewLeads(admin, accountId, startedAt);
    } catch (err) {
      console.error(
        '[external/leads] push falló:',
        err instanceof Error ? err.message : 'error'
      );
    }
  });
  return reply({ ok: true }, 200);
}
