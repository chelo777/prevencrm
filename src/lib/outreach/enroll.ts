// Inscripción de empresas en una secuencia. Decide, por empresa, si se
// inscribe y con qué correo; el endpoint valida el permiso antes (RLS).

export interface EnrollCandidate {
  id: string;
  stage: string;
  deal_id: string | null;
  best_email: string | null;
  best_email_status: string;
}

export type SkipReason = "sin_correo_verificado" | "etapa" | "ya_en_secuencia" | "ya_contactada_antes" | "baja";

/**
 * Correo a usar: el pedido explícito (si es de la empresa y no es inválido)
 * o el mejor correo si está verificado. Sin verificar o dudoso solo si lo
 * elige a mano la asesora (un correo por empresa en la ficha).
 */
export function pickEmail(
  c: EnrollCandidate,
  companyEmails: { email: string; verify_status: string }[],
  explicit: string | null,
): string | null {
  if (explicit) {
    const e = companyEmails.find((x) => x.email.toLowerCase() === explicit.toLowerCase());
    return e && e.verify_status !== "invalid" ? e.email.toLowerCase() : null;
  }
  if (c.best_email && c.best_email_status === "valid") return c.best_email.toLowerCase();
  return null;
}

export function skipReason(
  c: EnrollCandidate,
  email: string | null,
  opts: { live: Set<string>; previouslyContacted: Set<string>; suppressed: Set<string> },
): SkipReason | null {
  if (["respondio", "reunion", "cliente", "descartado"].includes(c.stage) || c.deal_id) return "etapa";
  if (opts.live.has(c.id)) return "ya_en_secuencia";
  if (opts.previouslyContacted.has(c.id)) return "ya_contactada_antes";
  if (!email) return "sin_correo_verificado";
  if (opts.suppressed.has(email)) return "baja";
  return null;
}

export const SKIP_LABELS: Record<SkipReason, string> = {
  sin_correo_verificado: "sin correo verificado",
  etapa: "ya avanzadas o descartadas",
  ya_en_secuencia: "ya en una secuencia",
  ya_contactada_antes: "ya contactadas antes",
  baja: "dadas de baja",
};
