// Revisión del correo mientras se escribe: lo que más empuja un correo en
// frío a la carpeta de spam o a que no lo contesten. Son avisos, no frenan.

const SPAMMY = ["gratis", "oferta", "descuento", "promo", "imperdible", "urgente", "último cupo", "100%", "garantizado"];

export function lintEmail(subject: string, body: string): string[] {
  const out: string[] = [];
  const all = `${subject} ${body}`.toLowerCase();
  const words = body.trim().split(/\s+/).filter(Boolean).length;
  if (subject.length > 60) out.push("El asunto es largo: en el celular se corta.");
  if (/[A-ZÁÉÍÓÚÑ]{5,}/.test(subject)) out.push("Evitá palabras en mayúsculas en el asunto.");
  if ((`${subject}${body}`.match(/!/g) ?? []).length > 1) out.push("Hay varios signos de exclamación: suenan a publicidad.");
  const found = SPAMMY.filter((w) => all.includes(w));
  if (found.length) out.push(`Palabras que suelen ir a spam: ${found.join(", ")}.`);
  if ((body.match(/https?:\/\//g) ?? []).length > 1) out.push("Más de un enlace en un primer contacto aumenta el riesgo de spam.");
  if (words > 150) out.push(`Son ${words} palabras: los correos cortos se leen más.`);
  if (words > 0 && !body.includes("?")) out.push("No hay ninguna pregunta: cerrá con una sola, fácil de contestar.");
  return out;
}
