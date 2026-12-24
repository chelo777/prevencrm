import { describe, expect, it } from "vitest";
import {
  applyCompanyFilter,
  endOfArgentinaDayIso,
  escapeLike,
  hasActiveCompanyFilters,
  parseCompanyFilter,
  parseCompanySort,
  scopeCompanyFilterToRole,
} from "./company-filter";

class Spy {
  ops: string[] = [];
  private add(s: string) { this.ops.push(s); return this; }
  eq(c: string, v: unknown) { return this.add(`eq ${c} ${v}`); }
  is(c: string, v: unknown) { return this.add(`is ${c} ${v}`); }
  gte(c: string, v: unknown) { return this.add(`gte ${c} ${v}`); }
  lte(c: string, v: unknown) { return this.add(`lte ${c} ${v}`); }
  ilike(c: string, p: string) { return this.add(`ilike ${c} ${p}`); }
  not(c: string, o: string, v: unknown) { return this.add(`not ${c} ${o} ${v}`); }
  in(c: string, v: readonly unknown[]) { return this.add(`in ${c} ${v.join(",")}`); }
}

describe("parseCompanyFilter", () => {
  it("ignora etapas y rangos inválidos", () => {
    const f = parseCompanyFilter({ etapa: "inventada", emp: "7" });
    expect(f.stage).toBeNull();
    expect(f.minEmployees).toBeNull();
    expect(hasActiveCompanyFilters(f)).toBe(false);
  });
  it("lee todos los filtros", () => {
    const f = parseCompanyFilter({ etapa: "contactado", q: "sur", rubro: "contab", ciudad: "Córdoba", emp: "50", correo: "1", wa: "1", asesor: "none", seguir: "hoy" });
    expect(f).toEqual({ stage: "contactado", q: "sur", category: "contab", city: "Córdoba", minEmployees: 50, withValidEmail: true, whatsappPublic: true, assignedTo: "none", dueToday: true, outreach: null, sequenceId: null });
  });
  it("arrays (param repetido) no son filtro", () => {
    expect(parseCompanyFilter({ etapa: ["nuevo", "cliente"] }).stage).toBeNull();
  });
});

describe("scopeCompanyFilterToRole", () => {
  const f = parseCompanyFilter({ asesor: "none" });
  it("admin pasa igual", () => expect(scopeCompanyFilterToRole(f, "admin", "u1")).toEqual(f));
  it("agent queda acotado a lo suyo, aunque pida 'sin asignar'", () => {
    const s = scopeCompanyFilterToRole(f, "agent", "u1");
    expect(s.assignedTo).toBe("u1");
    expect(scopeCompanyFilterToRole(s, "agent", "u1")).toEqual(s);
  });
});

describe("applyCompanyFilter", () => {
  it("traduce cada filtro", () => {
    const now = new Date("2026-12-16T15:00:00Z");
    const f = parseCompanyFilter({ etapa: "nuevo", q: "50%_off", emp: "10", correo: "1", asesor: "none", seguir: "hoy" });
    const spy = applyCompanyFilter(new Spy(), f, now);
    expect(spy.ops).toEqual([
      "eq stage nuevo",
      "ilike name %50  off%",
      "gte employees_est 10",
      "eq best_email_status valid",
      "is assigned_agent_id null",
      "not next_followup_at is null",
      "lte next_followup_at 2026-12-17T02:59:59.999Z",
    ]);
  });
  it("escapeLike neutraliza comodines y separadores de PostgREST", () => {
    expect(escapeLike("a%b_c,d(e)*")).toBe("a b c d e");
  });
  it("fin del día AR", () => {
    expect(endOfArgentinaDayIso(new Date("2026-12-17T01:00:00Z"))).toBe("2026-12-17T02:59:59.999Z");
  });
});

describe("filtro por secuencia de correos", () => {
  it("estado en curso / sin secuencia / secuencia puntual", () => {
    expect(applyCompanyFilter(new Spy(), parseCompanyFilter({ secuencia: "en_curso" })).ops).toEqual(["in outreach_status active,sending"]);
    expect(applyCompanyFilter(new Spy(), parseCompanyFilter({ secuencia: "ninguna" })).ops).toEqual(["is outreach_status null"]);
    const id = "6e9655a5-3bcf-4779-913f-2d81ff6e88b2";
    expect(applyCompanyFilter(new Spy(), parseCompanyFilter({ seq: id })).ops).toEqual([`eq outreach_sequence_id ${id}`]);
  });
  it("valores inventados se ignoran", () => {
    const f = parseCompanyFilter({ secuencia: "toString", seq: "no-es-uuid" });
    expect(f.outreach).toBeNull();
    expect(f.sequenceId).toBeNull();
    expect(hasActiveCompanyFilters(parseCompanyFilter({ secuencia: "respondio" }))).toBe(true);
  });
});

describe("parseCompanySort", () => {
  it("solo acepta la lista cerrada", () => {
    expect(parseCompanySort("empleados")).toBe("empleados");
    expect(parseCompanySort("account_id")).toBe("prioridad");
    expect(parseCompanySort("constructor")).toBe("prioridad");
    expect(parseCompanySort(undefined)).toBe("prioridad");
  });
});
