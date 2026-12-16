// Enlace de baja firmado: /baja/<enrollmentId>.<firma>. Sin tabla de
// tokens: la firma HMAC (clave derivada de ENCRYPTION_KEY) impide fabricar
// bajas ajenas. Rotar ENCRYPTION_KEY invalida los enlaces viejos: la baja
// por respuesta "baja" sigue funcionando igual.

import { createHmac, timingSafeEqual } from "node:crypto";

function key(secret: string): Buffer {
  return createHmac("sha256", secret).update("outreach-unsubscribe-v1").digest();
}

function sign(enrollmentId: string, secret: string): string {
  return createHmac("sha256", key(secret)).update(enrollmentId).digest("base64url").slice(0, 22);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function unsubscribeToken(enrollmentId: string, secret: string): string {
  return `${enrollmentId}.${sign(enrollmentId, secret)}`;
}

/** Devuelve el enrollmentId si la firma es válida; si no, null. */
export function verifyUnsubscribeToken(token: string, secret: string): string | null {
  const [id, sig] = token.split(".");
  if (!id || !sig || !UUID.test(id)) return null;
  const expected = Buffer.from(sign(id, secret));
  const given = Buffer.from(sig);
  if (expected.length !== given.length) return null;
  return timingSafeEqual(expected, given) ? id : null;
}

export function unsubscribeSecret(env: NodeJS.ProcessEnv = process.env): string | null {
  return env.ENCRYPTION_KEY?.trim() || null;
}
