import { describe, expect, it } from "vitest";
import { lintEmail } from "./email-lint";
import { DEFAULT_ROLE, emailStyleError, parseEmailStyle, stripWrittenSignature } from "./email-style";
import { renderEmail } from "./render";

const vars = { empresa: "Estudio Pérez", rubro: "Estudio Contable", ciudad: "Córdoba", asesor: "Alexis Moyano" };
const base = { subject: "Hola", body: "Hola {empresa}\n\nSaludos,\n{asesor}\nAsesor\n{ciudad}", vars, unsubscribeUrl: "https://x/baja/t" };
const html = (extra: Record<string, unknown> = {}) => parseEmailStyle({ format: "html", ...extra });

describe("diseño del correo", () => {
  it("sin configurar sale solo texto", () => {
    const r = renderEmail({ ...base, style: parseEmailStyle({}) });
    expect(r.html).toBeNull();
    expect(r.text).toContain(`Te escribe Alexis Moyano, ${DEFAULT_ROLE}`);
  });
  it("valores raros caen al predeterminado y el pie nunca baja de 11 px", () => {
    const s = parseEmailStyle({ font: "comic", size: 90, footerSize: 6, signature: { accent: "x", logoUrl: "javascript:alert(1)" } });
    expect(s).toMatchObject({ font: "default", size: 15, footerSize: 11 });
    expect(s.signature).toMatchObject({ accent: "none", logoUrl: "", role: DEFAULT_ROLE });
  });
  it("escapa los datos de la empresa", () => {
    const r = renderEmail({ ...base, vars: { ...vars, empresa: "<script>x</script>" }, style: html() });
    expect(r.html).not.toContain("<script>");
    expect(r.html).toContain("&lt;script&gt;");
  });
  it("baja e identificación en las dos versiones", () => {
    for (const enabled of [true, false]) {
      const r = renderEmail({ ...base, style: html({ signature: { enabled } }) });
      for (const v of [r.text, r.html!]) {
        expect(v).toContain("https://x/baja/t");
        expect(v).toContain("Alexis Moyano");
        expect(v).toContain(DEFAULT_ROLE);
      }
    }
  });
  it("aplica fuente y tamaños", () => {
    const r = renderEmail({ ...base, style: html({ font: "georgia", size: 16, footerSize: 12 }) });
    expect(r.html).toContain("font-family:Georgia");
    expect(r.html).toContain("font-size:16px");
    expect(r.html).toContain("font-size:12px");
  });
  it("con firma configurada no firma dos veces", () => {
    const r = renderEmail({ ...base, style: html({ signature: { enabled: true } }) });
    expect(r.text.match(/Alexis Moyano/g)).toHaveLength(1);
    expect(r.text).toContain("Saludos,");
  });
  it("la presentación del cuerpo no se confunde con una firma", () => {
    expect(stripWrittenSignature("Hola\n\nSoy {asesor}, asesor.")).toBe("Hola\n\nSoy {asesor}, asesor.");
    expect(stripWrittenSignature("Hola\n\nSaludos,\n{asesor}\nRol\n{ciudad}")).toBe("Hola\n\nSaludos,");
  });
  it("no deja firmar como la empresa ni con un logo sin https", () => {
    expect(emailStyleError({ signature: { name: "Prevencion Salud Córdoba" } })).toBeTruthy();
    expect(emailStyleError({ signature: { name: "Alexis Moyano" } })).toBeNull();
    expect(emailStyleError({ signature: { logoUrl: "http://x.com/a.png" } })).toBeTruthy();
  });
});

describe("revisión del correo", () => {
  it("avisa lo que va a spam y calla si está bien", () => {
    expect(lintEmail("Consulta por el equipo", "Hola, ¿te sirve que te pase una comparación?")).toEqual([]);
    expect(lintEmail("OFERTA imperdible", "Gratis!! ".repeat(2)).length).toBeGreaterThan(2);
  });
});
