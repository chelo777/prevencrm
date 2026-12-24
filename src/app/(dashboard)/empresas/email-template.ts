// Texto del botón "Correo" de la ficha: abre el programa de correo del asesor
// con mailto:, nada se envía desde la app. Los automáticos van por secuencias.

export interface EmailTemplate {
  subject: string;
  body: string;
}

export const DEFAULT_TEMPLATE: EmailTemplate = {
  subject: "Cobertura de salud para el equipo de {empresa}",
  body: [
    "Hola, ¿cómo están?",
    "",
    "Soy {asesor}, asesor comercial de Prevención Salud. Les escribo porque trabajamos con empresas del rubro {rubro} en {ciudad} armando planes de salud corporativos para sus equipos.",
    "",
    "¿Les interesaría que les pase una propuesta? Con saber cuántas personas son lo armo en el día.",
    "",
    "Saludos,",
    "{asesor}",
    "Asesor comercial de Prevención Salud",
  ].join("\n"),
};

const FALLBACKS: Record<string, string> = { empresa: "su empresa", rubro: "su rubro", ciudad: "la zona" };

export function fillTemplate(text: string, vars: Record<string, string | null | undefined>): string {
  return text.replace(/\{(\w+)\}/g, (_m, k: string) => vars[k] || FALLBACKS[k] || "");
}

export function mailtoHref(to: string, subject: string, body: string): string {
  return `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
