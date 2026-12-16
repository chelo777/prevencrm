import { describe, expect, it } from "vitest";
import { pickEmail, skipReason, type EnrollCandidate } from "./enroll";

const base: EnrollCandidate = { id: "c1", stage: "nuevo", deal_id: null, best_email: "Info@X.com", best_email_status: "valid" };
const none = { live: new Set<string>(), previouslyContacted: new Set<string>(), suppressed: new Set<string>() };

describe("pickEmail", () => {
  it("usa el mejor correo solo si está verificado", () => {
    expect(pickEmail(base, [], null)).toBe("info@x.com");
    expect(pickEmail({ ...base, best_email_status: "risky" }, [], null)).toBeNull();
  });
  it("uno elegido a mano tiene que ser de la empresa y no inválido", () => {
    const emails = [{ email: "rrhh@x.com", verify_status: "risky" }, { email: "mal@x.com", verify_status: "invalid" }];
    expect(pickEmail(base, emails, "RRHH@x.com")).toBe("rrhh@x.com");
    expect(pickEmail(base, emails, "mal@x.com")).toBeNull();
    expect(pickEmail(base, emails, "ajeno@otro.com")).toBeNull();
  });
});

describe("skipReason", () => {
  it("inscribible", () => {
    expect(skipReason(base, "info@x.com", none)).toBeNull();
  });
  it("etapa avanzada u oportunidad ya creada", () => {
    expect(skipReason({ ...base, stage: "respondio" }, "info@x.com", none)).toBe("etapa");
    expect(skipReason({ ...base, deal_id: "d" }, "info@x.com", none)).toBe("etapa");
  });
  it("ya en secuencia, ya contactada, sin correo y baja", () => {
    expect(skipReason(base, "info@x.com", { ...none, live: new Set(["c1"]) })).toBe("ya_en_secuencia");
    expect(skipReason(base, "info@x.com", { ...none, previouslyContacted: new Set(["c1"]) })).toBe("ya_contactada_antes");
    expect(skipReason(base, null, none)).toBe("sin_correo_verificado");
    expect(skipReason(base, "info@x.com", { ...none, suppressed: new Set(["info@x.com"]) })).toBe("baja");
  });
});
