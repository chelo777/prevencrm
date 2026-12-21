// Token de la "prueba en vivo": <accountId>.<vence en ms>.<firma>.
//
// El panel abre la landing con ?lp_test=<token>; la landing mide qué cargó y
// lo informa a /api/external/landing/test-report con el mismo token. Sin tabla
// de tokens: la firma HMAC (clave derivada de ENCRYPTION_KEY) impide que un
// tercero escriba resultados falsos en la cuenta, y el vencimiento corto
// limita la reutilización.

import { createHmac, timingSafeEqual } from "node:crypto";

export const TEST_TOKEN_TTL_MS = 15 * 60_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function key(secret: string): Buffer {
  return createHmac("sha256", secret).update("landing-live-test-v1").digest();
}

function sign(payload: string, secret: string): string {
  return createHmac("sha256", key(secret)).update(payload).digest("base64url").slice(0, 32);
}

export function landingTestSecret(): string | null {
  return process.env.ENCRYPTION_KEY || null;
}

export function createTestToken(accountId: string, secret: string, now = Date.now()): string {
  const payload = `${accountId}.${now + TEST_TOKEN_TTL_MS}`;
  return `${payload}.${sign(payload, secret)}`;
}

/** Devuelve el accountId si el token es auténtico y no venció. */
export function verifyTestToken(token: unknown, secret: string, now = Date.now()): string | null {
  if (typeof token !== "string" || token.length > 120) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [accountId, exp, sig] = parts;
  if (!UUID.test(accountId) || !/^\d{13}$/.test(exp)) return null;
  const expected = Buffer.from(sign(`${accountId}.${exp}`, secret));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  return Number(exp) > now ? accountId : null;
}
