import { describe, expect, it } from "vitest";
import { nextStepAfter, parseEntryFilter, stepConditionMet, validateSequence } from "./sequence-model";

const email = { kind: "email", wait_days: 3, subject: "a", body: "b" };
const task = { kind: "task", wait_days: 2, config: { title: "Llamar" } };
const seq = (steps: unknown[], extra = {}) => validateSequence({ name: "x", steps, ...extra });

describe("validateSequence", () => {
  it("acepta correos sin tipo (secuencias viejas) y el primero sale sin espera", () => {
    const r = seq([{ wait_days: 5, subject: "a", body: "b" }, task]);
    expect(r.ok && r.value.steps.map((s) => [s.kind, s.wait_days])).toEqual([["email", 0], ["task", 2]]);
  });
  it("rechaza lo inválido", () => {
    expect(seq([]).ok).toBe(false);
    expect(seq([task]).ok).toBe(false);
    expect(seq(Array(7).fill(email)).ok).toBe(false);
    expect(seq([{ ...email, wait_days: 61 }]).ok).toBe(false);
    expect(seq([email, { kind: "set_stage", config: { stage: "cliente" } }]).ok).toBe(false);
    expect(seq([email, { kind: "webhook" }]).ok).toBe(false);
    expect(seq([email], { daily_enroll_cap: 500 }).ok).toBe(false);
  });
  it("descartar solo al final", () => {
    const discard = { kind: "set_stage", config: { stage: "descartado" } };
    expect(seq([email, discard]).ok).toBe(true);
    expect(seq([discard, email]).ok).toBe(false);
  });
});

describe("condiciones y avance", () => {
  const c = { phone_e164: null, whatsapp_public: false, employees_est: 12 };
  it("evalúa cada condición", () => {
    expect(stepConditionMet(null, c)).toBe(true);
    expect(stepConditionMet({ has_phone: true }, c)).toBe(false);
    expect(stepConditionMet({ min_employees: 10 }, c)).toBe(true);
    expect(stepConditionMet({ min_employees: 10, whatsapp_public: true }, c)).toBe(false);
  });
  it("próximo paso", () => {
    const s = [{ position: 1 }, { position: 2 }];
    expect(nextStepAfter(s, 1)?.position).toBe(2);
    expect(nextStepAfter(s, 2)).toBeNull();
  });
  it("el filtro de entrada solo deja claves conocidas", () => {
    expect(parseEntryFilter({ rubro: " contab ", emp: "7", asesor: "none", wa: "1" })).toEqual({ rubro: "contab", wa: "1" });
  });
});
