import { describe, expect, it } from "vitest";
import { cleanEmail, emailKind, enrichCompany, parseEmployees, type EnrichInput } from "./enrich";
import { TREG_ENDPOINTS } from "./treg";
import { errResult, FakeTregClient, okResult } from "./treg.test-helpers";

const base: EnrichInput = {
  name: "Estudio Contable Castaño",
  domain: "estudiocontablecordoba.com",
  city: "Córdoba",
  enrichAttempts: 0,
  knownEmails: [],
};

describe("parseEmployees", () => {
  it.each([
    ["11 to 50", 31],
    ["11-50", 31],
    ["51 - 200", 126],
    ["1,001-5,000", 3001],
    ["10001+", 10001],
    ["25", 25],
    [40, 40],
  ])("%s → %s", (input, expected) => {
    expect(parseEmployees(input)).toBe(expected);
  });
  it("basura → null", () => {
    expect(parseEmployees(null)).toBeNull();
    expect(parseEmployees("")).toBeNull();
    expect(parseEmployees("muchos")).toBeNull();
  });
});

describe("emailKind / cleanEmail", () => {
  it("rol vs persona", () => {
    expect(emailKind("info@x.com")).toBe("role");
    expect(emailKind("rrhh@x.com")).toBe("role");
    expect(emailKind("juan.perez@x.com")).toBe("person");
  });
  it("limpia y valida", () => {
    expect(cleanEmail(" MAILTO:Info@X.com ")).toBe("info@x.com");
    expect(cleanEmail("sin-arroba")).toBeNull();
    expect(cleanEmail(3)).toBeNull();
  });
});

describe("enrichCompany", () => {
  it("con datos y correos del enrich: no llama a anymailfinder y verifica", async () => {
    const treg = new FakeTregClient()
      .on(TREG_ENDPOINTS.enrich, okResult({ output: { employees: "11 to 50", linkedin_url: "https://li/x", industry: "Accounting", emails: ["info@estudiocontablecordoba.com"] } }, 900))
      .on(TREG_ENDPOINTS.verify, okResult({ output: { valid: true, status: "valid" } }, 750));
    const r = await enrichCompany(base, treg);
    expect(treg.callsTo(TREG_ENDPOINTS.emailsList)).toHaveLength(0);
    expect(treg.callsTo(TREG_ENDPOINTS.enrich)[0].body).toEqual({ name: base.name, domain: base.domain });
    expect(r.patch).toMatchObject({ enrichStatus: "done", enrichAttempts: 1, employeesEst: 31, employeesSource: "11 to 50", linkedinUrl: "https://li/x" });
    expect(r.emails).toEqual([{ email: "info@estudiocontablecordoba.com", kind: "role", source: "treg.enrich", verifyStatus: "valid" }]);
    expect(r.calls.reduce((a, c) => a + c.costMicro, 0)).toBe(1650);
  });

  it("sin correos del enrich: busca en anymailfinder y marca inválidos", async () => {
    const treg = new FakeTregClient()
      .on(TREG_ENDPOINTS.enrich, okResult({ output: { employees: null } }))
      .on(TREG_ENDPOINTS.emailsList, okResult({ valid_emails: ["rrhh@estudiocontablecordoba.com"], emails: ["rrhh@estudiocontablecordoba.com", "ventas@estudiocontablecordoba.com"] }, 20000))
      .on(TREG_ENDPOINTS.verify, (b) => okResult({ output: { valid: b.email !== "ventas@estudiocontablecordoba.com", status: b.email === "ventas@estudiocontablecordoba.com" ? "invalid" : "valid" } }));
    const r = await enrichCompany(base, treg);
    expect(treg.callsTo(TREG_ENDPOINTS.emailsList)[0].body).toEqual({ domain: base.domain, email_type: "generic" });
    expect(r.emails.map((e) => [e.email, e.verifyStatus])).toEqual([
      ["rrhh@estudiocontablecordoba.com", "valid"],
      ["ventas@estudiocontablecordoba.com", "invalid"],
    ]);
    expect(r.patch.employeesEst).toBeUndefined();
  });

  it("sin dominio: no busca correos", async () => {
    const treg = new FakeTregClient().on(TREG_ENDPOINTS.enrich, okResult({ output: {} }));
    const r = await enrichCompany({ ...base, domain: null }, treg);
    expect(treg.callsTo(TREG_ENDPOINTS.enrich)[0].body).toEqual({ name: base.name });
    expect(treg.callsTo(TREG_ENDPOINTS.emailsList)).toHaveLength(0);
    expect(r.patch.enrichStatus).toBe("done");
  });

  it("si ya tenía correos no gasta en anymailfinder ni re-verifica", async () => {
    const treg = new FakeTregClient().on(TREG_ENDPOINTS.enrich, okResult({ output: { emails: ["info@estudiocontablecordoba.com"] } }));
    const r = await enrichCompany({ ...base, knownEmails: ["info@estudiocontablecordoba.com"] }, treg);
    expect(treg.calls.map((c) => c.endpoint)).toEqual([TREG_ENDPOINTS.enrich]);
    expect(r.emails).toEqual([]);
  });

  it("verifica como máximo 3 correos", async () => {
    const many = ["a1@x.com", "a2@x.com", "a3@x.com", "a4@x.com"];
    const treg = new FakeTregClient()
      .on(TREG_ENDPOINTS.enrich, okResult({ output: { emails: many } }))
      .on(TREG_ENDPOINTS.verify, okResult({ output: { valid: true } }));
    const r = await enrichCompany(base, treg);
    expect(treg.callsTo(TREG_ENDPOINTS.verify)).toHaveLength(3);
    expect(r.emails).toHaveLength(4);
    expect(r.emails[3].verifyStatus).toBe("unknown");
  });

  it("error reintentable: queda pending; al 3er intento, failed", async () => {
    const treg = new FakeTregClient().on(TREG_ENDPOINTS.enrich, errResult("retryable", 503));
    expect((await enrichCompany(base, treg)).patch).toEqual({ enrichStatus: "pending", enrichAttempts: 1 });
    expect((await enrichCompany({ ...base, enrichAttempts: 2 }, treg)).patch).toEqual({ enrichStatus: "failed", enrichAttempts: 3 });
  });

  it("sin saldo: frena la corrida", async () => {
    const treg = new FakeTregClient().on(TREG_ENDPOINTS.enrich, errResult("no_balance", 402));
    const r = await enrichCompany({ ...base, enrichAttempts: 2 }, treg);
    expect(r.stopReason).toBe("no_balance");
    // No gasta un intento ni la marca fallida: vuelve a la cola.
    expect(r.patch).toEqual({ enrichStatus: "pending", enrichAttempts: 2 });
  });
});
