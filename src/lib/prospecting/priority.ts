// ============================================================
// Prioridad corporativa 0–100. Porta `prioridad` de prospector-crm,
// reponderada: para planes corporativos importa poder escribirle (correo
// verificado) y que sea una empresa establecida, no si tiene celular.
// La cantidad de empleados suma cuando aparece, pero no domina: para
// PyMEs argentinas muchas veces no viene.
// ============================================================

export interface PriorityInput {
  hasValidEmail: boolean;
  hasAnyEmail: boolean;
  website: string | null;
  reviews: number;
  isClaimed: boolean;
  phoneValid: boolean;
  employeesEst: number | null;
  category: string | null;
}

/** Rubros con más caudal típico de empleados en relación de dependencia. */
const HIGH_POTENTIAL = [
  "contab", "contador", "abogad", "jurídic", "juridic", "estudio", "construc", "logíst",
  "logist", "transporte", "industria", "fábrica", "fabrica", "metal", "colegio", "escuela",
  "instituto", "concesionari", "distribuid", "mayorista", "laboratorio", "consultor",
  "inmobiliari", "seguridad", "limpieza", "software", "agencia", "hotel", "frigorífic",
  "frigorific", "agro", "call center",
];

export function isHighPotentialCategory(category: string | null): boolean {
  if (!category) return false;
  const c = category.toLowerCase();
  return HIGH_POTENTIAL.some((k) => c.includes(k));
}

export function computePriority(i: PriorityInput): number {
  let p = 0;
  if (i.hasValidEmail) p += 30;
  else if (i.hasAnyEmail) p += 10;
  if (i.website) p += 15;
  p += Math.min(20, Math.floor(Math.max(0, i.reviews) / 5));
  if (i.isClaimed) p += 5;
  if (i.phoneValid) p += 10;
  if (i.employeesEst != null) {
    if (i.employeesEst >= 50) p += 20;
    else if (i.employeesEst >= 10) p += 10;
  }
  if (isHighPotentialCategory(i.category)) p += 10;
  return Math.max(0, Math.min(100, p));
}
