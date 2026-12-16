// Plantilla del primer correo (fase 1: se abre en el programa de correo de
// la vendedora con mailto:, nada se envía desde la app). Editable y guardada
// en el navegador.

export const TEMPLATE_STORAGE_KEY = "empresas.emailTemplate.v1";

export interface EmailTemplate {
  subject: string;
  body: string;
}

export const DEFAULT_TEMPLATE: EmailTemplate = {
  subject: "Cobertura de salud para el equipo de {empresa}",
  body: [
    "Hola, ¿cómo están?",
    "",
    "Soy {asesor}, de Prevención Salud (Grupo Sancor Seguros). Les escribo porque trabajamos con empresas del rubro {rubro} en {ciudad} armando planes de salud corporativos para sus equipos.",
    "",
    "¿Les interesaría que les pase una propuesta? Con saber cuántas personas son lo armo en el día.",
    "",
    "Saludos,",
    "{asesor}",
    "Prevención Salud",
  ].join("\n"),
};

export function loadTemplate(): EmailTemplate {
  if (typeof window === "undefined") return DEFAULT_TEMPLATE;
  try {
    const raw = window.localStorage.getItem(TEMPLATE_STORAGE_KEY);
    if (!raw) return DEFAULT_TEMPLATE;
    const t = JSON.parse(raw) as Partial<EmailTemplate>;
    return {
      subject: typeof t.subject === "string" ? t.subject : DEFAULT_TEMPLATE.subject,
      body: typeof t.body === "string" ? t.body : DEFAULT_TEMPLATE.body,
    };
  } catch {
    return DEFAULT_TEMPLATE;
  }
}

export function saveTemplate(t: EmailTemplate) {
  window.localStorage.setItem(TEMPLATE_STORAGE_KEY, JSON.stringify(t));
}

const FALLBACKS: Record<string, string> = { empresa: "su empresa", rubro: "su rubro", ciudad: "la zona" };

export function fillTemplate(text: string, vars: Record<string, string | null | undefined>): string {
  return text.replace(/\{(\w+)\}/g, (_m, k: string) => vars[k] || FALLBACKS[k] || "");
}

export function mailtoHref(to: string, subject: string, body: string): string {
  return `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
