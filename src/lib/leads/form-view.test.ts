import { describe, expect, it } from "vitest";
import { arrangeFormRows, formSummary, type FormRow } from "./form-view";
import { parseLandingLead } from "./landing";

const landingRows = (extra: Record<string, unknown> = {}): FormRow[] => {
  const r = parseLandingLead({
    requestId: "11111111-2222-3333-4444-555555555555",
    nombre: "Juana Prueba",
    email: "juana@gmail.com",
    telephoneArea: "351",
    telephoneNumber: "6123456",
    workTypeId: "2",
    titularWageRange: "Entre $1.200.000 y $1.800.000",
    codigoPostal: "5000",
    localidad: "Córdoba",
    provincia: "Córdoba",
    titularAge: "34",
    ...extra,
  });
  if (!r.ok) throw new Error(r.field);
  return Object.entries(r.lead.customFields).map(([name, value]) => ({ name, value }));
};

describe("arrangeFormRows", () => {
  it("ordena titular, grupo, cónyuge, hijos y ubicación, y oculta lo repetido", () => {
    const rows = landingRows({
      includeSpouse: true,
      spouseAge: "33",
      contributionUnification: true,
      workTypeIdSpouse: "3",
      spouseCategory: "C",
      includeChildren: true,
      childrenCount: "2",
    });
    expect(arrangeFormRows(rows).map((r) => r.name)).toEqual([
      "Edad",
      "Situación Laboral",
      "Sueldo bruto del titular",
      "¿A quiénes querés incluir en el plan?",
      "Edad Cónyuge",
      "¿Unifica aportes?",
      "Situación laboral Cónyuge",
      "Categoría de monotributo cónyuge",
      "Hijos",
      "Localidad",
    ]);
  });

  it("deja Ciudad si no hay Localidad y manda al final los campos desconocidos", () => {
    const rows = [
      { name: "Zeta", value: "x" },
      { name: "ciudad", value: "Rosario" },
      { name: "edad", value: "40" },
    ];
    expect(arrangeFormRows(rows).map((r) => r.name)).toEqual(["edad", "ciudad", "Zeta"]);
  });
});

describe("formSummary", () => {
  it("resume un grupo familiar completo", () => {
    const rows = landingRows({
      includeSpouse: true,
      spouseAge: "33",
      contributionUnification: true,
      workTypeIdSpouse: "3",
      spouseCategory: "C",
      includeChildren: true,
      childrenCount: "2",
    });
    expect(formSummary(rows)).toBe(
      "34 años · Relación de dependencia · Cónyuge 33 (unifica, monotributo C) · 2 hijos · Córdoba",
    );
  });

  it("resume un monotributista solo", () => {
    const rows = landingRows({ workTypeId: "3", titularCategory: "D", includeChildren: true, childrenCount: "1" });
    expect(formSummary(rows)).toBe("34 años · Monotributista D · 1 hijo · Córdoba");
  });

  it("no inventa un resumen con preguntas que no conoce", () => {
    expect(formSummary([{ name: "¿Cuál es tu consulta?", value: "Precio" }])).toBeNull();
  });
});
