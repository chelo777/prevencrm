// ============================================================
// Cómo se muestran las respuestas del formulario en el detalle del lead.
// Funciones puras: ordenan, ocultan lo repetido y arman un resumen para cotizar.
// Los nombres son los del cotizador oficial (los usan la landing y los leads históricos).
// ============================================================

export interface FormRow {
  name: string;
  value: string;
}

const key = (s: string) => s.trim().toLowerCase();

// Orden pensado para cotizar: titular, grupo, cónyuge, hijos, ubicación.
const ORDER = [
  "Edad",
  "Situación Laboral",
  "Sueldo bruto del titular",
  "Categoría de monotributo",
  "¿A quiénes querés incluir en el plan?",
  "Edad Cónyuge",
  "¿Unifica aportes?",
  "Situación laboral Cónyuge",
  "Sueldo bruto del cónyuge",
  "Categoría de monotributo cónyuge",
  "Hijos",
  "Localidad",
  "Ciudad",
  "Código Postal",
].map(key);

/** Ordena las respuestas y oculta Ciudad y Código Postal cuando ya están dentro de Localidad. */
export function arrangeFormRows(rows: FormRow[]): FormRow[] {
  const names = new Set(rows.map((r) => key(r.name)));
  const hidden = names.has("localidad") ? new Set(["ciudad", "código postal"]) : new Set<string>();
  const rank = (r: FormRow) => {
    const i = ORDER.indexOf(key(r.name));
    return i === -1 ? ORDER.length : i;
  };
  return rows
    .filter((r) => !hidden.has(key(r.name)))
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, "es"));
}

/**
 * Resumen de una línea para cotizar, por ejemplo:
 * "34 años · Relación de dependencia · Cónyuge 33 (unifica, monotributo C) · 2 hijos · Córdoba".
 * Devuelve null si no hay datos suficientes (por ejemplo, un formulario de Meta con otras preguntas).
 */
export function formSummary(rows: FormRow[]): string | null {
  const get = (name: string) => rows.find((r) => key(r.name) === key(name))?.value.trim() || "";
  const parts: string[] = [];

  const age = get("Edad");
  if (age) parts.push(/^\d+$/.test(age) ? `${age} años` : age);

  const work = get("Situación Laboral");
  const cat = get("Categoría de monotributo");
  if (work) parts.push(cat ? `${work} ${cat}` : work);

  const spouseAge = get("Edad Cónyuge");
  if (spouseAge) {
    const extra: string[] = [];
    if (get("¿Unifica aportes?") === "Sí") {
      const spouseWork = get("Situación laboral Cónyuge");
      const spouseCat = get("Categoría de monotributo cónyuge");
      extra.push("unifica");
      if (spouseCat) extra.push(`monotributo ${spouseCat}`);
      else if (spouseWork) extra.push(spouseWork.toLowerCase());
    }
    parts.push(`Cónyuge ${spouseAge}${extra.length ? ` (${extra.join(", ")})` : ""}`);
  }

  const kids = get("Hijos");
  if (kids) parts.push(kids === "1" ? "1 hijo" : `${kids} hijos`);

  const place = get("Ciudad") || get("Localidad");
  if (place) parts.push(place);

  return parts.length >= 2 ? parts.join(" · ") : null;
}
