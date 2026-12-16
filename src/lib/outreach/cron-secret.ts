import { createHash, timingSafeEqual } from "node:crypto";

/** Comparación en tiempo constante del secreto del cron. */
export function secretMatches(given: string | null, expected: string): boolean {
  if (!given) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}
