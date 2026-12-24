// Modelo de una secuencia: pasos, condiciones y validación. Puro: lo usan
// el editor, la ruta que guarda y los ciclos del cron.

export type StepKind = "email" | "task" | "set_stage";
export const STEP_STAGES = ["contactado", "descartado"] as const;
export type StepStage = (typeof STEP_STAGES)[number];

/** Si no se cumple, el paso se saltea y la secuencia sigue. */
export interface StepCondition {
  has_phone?: boolean;
  whatsapp_public?: boolean;
  min_employees?: number;
}

export interface SequenceStep {
  position: number;
  kind: StepKind;
  wait_days: number;
  subject: string | null;
  body: string | null;
  config: { title?: string; stage?: StepStage };
  condition: StepCondition | null;
}
export type StepInput = Omit<SequenceStep, "position">;

/** Filtro de entrada: las mismas claves que la URL de /empresas. */
export interface EntryFilter {
  rubro?: string;
  ciudad?: string;
  emp?: "10" | "50";
  wa?: "1";
}

export interface SequenceInput {
  name: string;
  description: string | null;
  active: boolean;
  trigger_type: "manual" | "auto";
  entry_filter: EntryFilter;
  daily_enroll_cap: number;
  steps: StepInput[];
}

export const MAX_STEPS = 10;
export const MAX_EMAILS = 6;
export const DEFAULT_ENROLL_CAP = 20;

export const STEP_COLUMNS = "position, kind, wait_days, subject, body, config, condition";

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

export function parseCondition(raw: unknown): StepCondition | null {
  const r = obj(raw);
  const c: StepCondition = {};
  if (r.has_phone === true) c.has_phone = true;
  if (r.whatsapp_public === true) c.whatsapp_public = true;
  const n = Number(r.min_employees);
  if (Number.isInteger(n) && n > 0 && n <= 100_000) c.min_employees = n;
  return Object.keys(c).length ? c : null;
}

export function parseEntryFilter(raw: unknown): EntryFilter {
  const r = obj(raw);
  const f: EntryFilter = {};
  if (typeof r.rubro === "string" && r.rubro.trim()) f.rubro = r.rubro.trim().slice(0, 80);
  if (typeof r.ciudad === "string" && r.ciudad.trim()) f.ciudad = r.ciudad.trim().slice(0, 80);
  if (r.emp === "10" || r.emp === "50") f.emp = r.emp;
  if (r.wa === "1") f.wa = "1";
  return f;
}

export type Validation = { ok: true; value: SequenceInput } | { ok: false; error: string };

export function validateSequence(raw: unknown): Validation {
  const r = obj(raw);
  const fail = (error: string): Validation => ({ ok: false, error });
  const name = typeof r.name === "string" ? r.name.trim().slice(0, 120) : "";
  if (!name) return fail("Poné un nombre a la secuencia");
  const steps = Array.isArray(r.steps) ? r.steps : [];
  if (steps.length === 0 || steps.length > MAX_STEPS) return fail(`La secuencia tiene que tener entre 1 y ${MAX_STEPS} pasos`);

  const clean: StepInput[] = [];
  for (const [i, rawStep] of steps.entries()) {
    const s = obj(rawStep);
    const at = `Paso ${i + 1}`;
    const kind = s.kind ?? "email";
    const wait = Number(s.wait_days ?? 0);
    if (!Number.isInteger(wait) || wait < 0 || wait > 60) return fail(`${at}: los días de espera van de 0 a 60`);
    const base = { wait_days: i === 0 ? 0 : wait, condition: parseCondition(s.condition) };
    const config = obj(s.config);
    if (kind === "email") {
      const subject = typeof s.subject === "string" ? s.subject.replace(/[\r\n]+/g, " ").trim() : "";
      const body = typeof s.body === "string" ? s.body.trim() : "";
      if (!subject || subject.length > 200) return fail(`${at}: el asunto está vacío o es muy largo`);
      if (!body || body.length > 5000) return fail(`${at}: el texto está vacío o es muy largo`);
      clean.push({ ...base, kind, subject, body, config: {} });
    } else if (kind === "task") {
      const title = typeof config.title === "string" ? config.title.trim().slice(0, 120) : "";
      if (!title) return fail(`${at}: escribí qué tiene que hacer el asesor`);
      clean.push({ ...base, kind, subject: null, body: null, config: { title } });
    } else if (kind === "set_stage") {
      const stage = config.stage as StepStage;
      if (!STEP_STAGES.includes(stage)) return fail(`${at}: elegí a qué etapa pasa la empresa`);
      if (stage === "descartado" && i < steps.length - 1) return fail(`${at}: descartar la empresa corta la secuencia, tiene que ser el último paso`);
      clean.push({ ...base, kind, subject: null, body: null, config: { stage } });
    } else return fail(`${at}: tipo de paso desconocido`);
  }
  const emails = clean.filter((s) => s.kind === "email").length;
  if (emails === 0) return fail("La secuencia tiene que tener al menos un correo");
  if (emails > MAX_EMAILS) return fail(`Como mucho ${MAX_EMAILS} correos por secuencia`);

  const cap = Number(r.daily_enroll_cap ?? DEFAULT_ENROLL_CAP);
  if (!Number.isInteger(cap) || cap < 1 || cap > 100) return fail("El tope diario de empresas va de 1 a 100");
  return {
    ok: true,
    value: {
      name,
      description: typeof r.description === "string" && r.description.trim() ? r.description.trim().slice(0, 300) : null,
      active: r.active !== false,
      trigger_type: r.trigger_type === "auto" ? "auto" : "manual",
      entry_filter: parseEntryFilter(r.entry_filter),
      daily_enroll_cap: cap,
      steps: clean,
    },
  };
}

export interface ConditionCompany {
  phone_e164: string | null;
  whatsapp_public: boolean;
  employees_est: number | null;
}

export function stepConditionMet(c: StepCondition | null, company: ConditionCompany): boolean {
  if (!c) return true;
  if (c.has_phone && !company.phone_e164) return false;
  if (c.whatsapp_public && !company.whatsapp_public) return false;
  if (c.min_employees && (company.employees_est ?? 0) < c.min_employees) return false;
  return true;
}

export function nextStepAfter<S extends { position: number }>(steps: S[], position: number): S | null {
  return steps.filter((s) => s.position > position).sort((a, b) => a.position - b.position)[0] ?? null;
}
