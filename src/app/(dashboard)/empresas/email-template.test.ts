import { describe, expect, it } from "vitest";
import { DEFAULT_TEMPLATE, fillTemplate, mailtoHref } from "./email-template";

describe("plantilla de correo", () => {
  it("completa variables y usa genéricos si faltan", () => {
    expect(fillTemplate("{empresa} / {rubro} / {ciudad} / {asesor}", { empresa: "ACME", rubro: null, ciudad: "Córdoba", asesor: "Ale" }))
      .toBe("ACME / su rubro / Córdoba / Ale");
  });
  it("la plantilla por defecto no deja llaves sin reemplazar", () => {
    const out = fillTemplate(DEFAULT_TEMPLATE.body, { empresa: "ACME", rubro: "logística", ciudad: "Córdoba", asesor: "Ale" });
    expect(out).not.toMatch(/\{\w+\}/);
  });
  it("mailto codifica asunto y cuerpo", () => {
    expect(mailtoHref("info@x.com", "Hola & chau", "a\nb")).toBe("mailto:info%40x.com?subject=Hola%20%26%20chau&body=a%0Ab");
  });
});
