import { describe, expect, it } from "vitest";
import { buildHeaders, fillVars, newMessageId, renderEmail } from "./render";
import { SEQUENCE_TEMPLATES } from "./templates";
import { unsubscribeToken, verifyUnsubscribeToken } from "./unsubscribe";

const vars = { empresa: "Estudio Pérez", rubro: "Estudio Contable", ciudad: "Córdoba", asesor: "Alexis Moyano" };

describe("variables", () => {
  it("reemplaza y pasa el rubro a minúsculas", () => {
    expect(fillVars("{empresa} · {rubro} · {ciudad} · {asesor}", vars)).toBe(
      "Estudio Pérez · estudio contable · Córdoba · Alexis Moyano",
    );
  });
  it("un dato faltante queda neutro, nunca null ni la llave", () => {
    const out = fillVars("en {ciudad}, {rubro}", { ...vars, ciudad: null, rubro: null });
    expect(out).toBe("en tu zona, tu rubro");
  });
  it("las plantillas base no dejan variables sin resolver", () => {
    for (const t of SEQUENCE_TEMPLATES)
      for (const s of t.steps) {
        if (!s.subject || !s.body) continue; // tarea: no es un correo
        const r = renderEmail({ subject: s.subject, body: s.body, vars, unsubscribeUrl: "https://x/baja/t" });
        expect(r.text).not.toMatch(/\{[a-z]+\}/);
        expect(r.subject).not.toMatch(/\{[a-z]+\}/);
      }
  });
});

describe("render", () => {
  it("agrega pie legal con enlace de baja", () => {
    const r = renderEmail({ subject: "Hola {empresa}", body: "Cuerpo", vars, unsubscribeUrl: "https://app/baja/abc" });
    expect(r.subject).toBe("Hola Estudio Pérez");
    expect(r.text).toContain("fuentes públicas");
    expect(r.text).toContain("https://app/baja/abc");
    expect(r.text).toContain('respondé "baja"');
  });
  it("en modo prueba indica el destinatario real arriba", () => {
    const r = renderEmail({ subject: "s", body: "b", vars, unsubscribeUrl: "u", testOriginalTo: "info@x.com" });
    expect(r.text.split("\n")[0]).toContain("info@x.com");
  });
  it("el asunto no puede inyectar encabezados", () => {
    const r = renderEmail({ subject: "a\r\nBcc: x@y.com", body: "b", vars, unsubscribeUrl: "u" });
    expect(r.subject).not.toMatch(/[\r\n]/);
  });
  it("encabezados de baja en un clic", () => {
    const h = buildHeaders("https://app/api/outreach/unsubscribe/t", "empresas@d.com");
    expect(h["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect(h["List-Unsubscribe"]).toContain("mailto:empresas@d.com?subject=baja");
  });
  it("Message-ID con el dominio de la casilla", () => {
    expect(newMessageId("empresas@prevencion-salud.com", "abc")).toBe("abc@prevencion-salud.com");
  });
});

describe("token de baja", () => {
  const id = "6e9655a5-3bcf-4779-913f-2d81ff6e88b2";
  it("ida y vuelta", () => {
    expect(verifyUnsubscribeToken(unsubscribeToken(id, "k"), "k")).toBe(id);
  });
  it("con otra clave o firma alterada no vale", () => {
    const t = unsubscribeToken(id, "k");
    expect(verifyUnsubscribeToken(t, "otra")).toBeNull();
    expect(verifyUnsubscribeToken(t.slice(0, -1) + (t.endsWith("A") ? "B" : "A"), "k")).toBeNull();
    expect(verifyUnsubscribeToken("no-uuid.abc", "k")).toBeNull();
  });
});
