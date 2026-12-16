// Etapas de prospección de una empresa (antes de ser oportunidad).
// Porta ETAPAS + actualizarLead de prospector-crm.

export const COMPANY_STAGES = ["nuevo", "contactado", "respondio", "reunion", "cliente", "descartado"] as const;
export type CompanyStage = (typeof COMPANY_STAGES)[number];

export const STAGE_LABELS: Record<CompanyStage, string> = {
  nuevo: "Nueva",
  contactado: "Contactada",
  respondio: "Respondió",
  reunion: "Reunión",
  cliente: "Cliente",
  descartado: "Descartada",
};

export const FOLLOWUP_DAYS = 3;

export function isCompanyStage(v: unknown): v is CompanyStage {
  return typeof v === "string" && (COMPANY_STAGES as readonly string[]).includes(v);
}

/**
 * Seguimiento al cambiar de etapa:
 *  - contactado → se agenda a FOLLOWUP_DAYS días (si no había uno más próximo pedido).
 *  - cliente / descartado → se anula.
 *  - el resto → se deja como estaba (undefined = no tocar).
 */
export function followupForStage(stage: CompanyStage, now: Date = new Date()): string | null | undefined {
  if (stage === "contactado") return new Date(now.getTime() + FOLLOWUP_DAYS * 86400_000).toISOString();
  if (stage === "cliente" || stage === "descartado") return null;
  return undefined;
}
