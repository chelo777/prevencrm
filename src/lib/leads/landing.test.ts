import { describe, expect, it } from "vitest";
import { buildEventPayload } from "./capi";
import { ingestLead } from "./ingest";
import { parseLandingLead } from "./landing";
import { FakeRepo } from "./leads.test-helpers";

const base = {
  requestId: "3f0c8a52-6a53-4a0e-9d0e-0d6f3c1b2a11",
  nombre: "Persona Prueba",
  email: "prueba@example.com",
  telephoneArea: "351",
  telephoneNumber: "5550000",
  workTypeId: "1",
  codigoPostal: "5000",
  localidad: "Córdoba",
  provincia: "Córdoba",
  titularAge: "34",
};
const lead = (extra: object = {}) => {
  const r = parseLandingLead({ ...base, ...extra });
  if (!r.ok) throw new Error(`inválido: ${r.field}`);
  return r.lead;
};
const invalid = (extra: object) => {
  const r = parseLandingLead({ ...base, ...extra });
  return r.ok ? null : r.field;
};

describe("parseLandingLead", () => {
  it("arma el lead con los nombres de campo del cotizador oficial", () => {
    const l = lead();
    expect(l.phoneE164).toBe("+5493515550000");
    expect(l.customFields).toEqual({
      "Situación Laboral": "Autónomo / Particular",
      Localidad: "(5000) Córdoba (Córdoba)",
      Ciudad: "Córdoba",
      "Código Postal": "5000",
      Edad: "34",
      "¿A quiénes querés incluir en el plan?": "Solo titular",
    });
  });

  it("exige sueldo en dependencia y categoría en monotributo", () => {
    expect(invalid({ workTypeId: "2" })).toBe("titularWageRange");
    expect(invalid({ workTypeId: "3", titularCategory: "Z" })).toBe("titularCategory");
    expect(lead({ workTypeId: "3", titularCategory: "D" }).customFields["Categoría de monotributo"]).toBe("D");
  });

  it("cónyuge con aportes unificados e hijos", () => {
    const f = lead({
      workTypeId: "2", titularWageRange: "Menos de $700.000",
      includeSpouse: true, spouseAge: "33", contributionUnification: true,
      workTypeIdSpouse: "3", spouseCategory: "B", includeChildren: true, childrenCount: "2",
    }).customFields;
    expect(f["¿A quiénes querés incluir en el plan?"]).toBe("Cónyuge, Concubino/a y Hijos");
    expect(f["Situación laboral Cónyuge"]).toBe("Monotributista");
    expect(f["Categoría de monotributo cónyuge"]).toBe("B");
    expect(f["Hijos"]).toBe("2");
  });

  it("acepta el envío tal cual sale del formulario de la landing", () => {
    const f = lead({
      workTypeId: "2", titularWageRange: "Entre $1.000.001 y $1.300.000", titularCategory: "",
      includeSpouse: true, spouseAge: "33", contributionUnification: true, workTypeIdSpouse: "3",
      spouseWageRange: "No especificado", spouseCategory: "B", includeChildren: true,
      childrenCount: "2", website: "", utmSource: "", utmCampaign: "", utmContent: "",
    }).customFields;
    expect(Object.keys(f)).toHaveLength(12);
    expect(f["Sueldo bruto del titular"]).toBe("Entre $1.000.001 y $1.300.000");
    expect(f["Sueldo bruto del cónyuge"]).toBeUndefined();
  });

  it("un autónomo no unifica aportes aunque el navegador lo mande", () => {
    const f = lead({ includeSpouse: true, spouseAge: "33", contributionUnification: true }).customFields;
    expect(f["¿Unifica aportes?"]).toBeUndefined();
    expect(f["Situación laboral Cónyuge"]).toBeUndefined();
  });

  it("rechaza teléfono, email, edad e id inválidos", () => {
    expect(invalid({ telephoneNumber: "555000" })).toBe("telephoneNumber");
    expect(invalid({ telephoneArea: "0351" })).toBe("telephoneArea");
    expect(invalid({ email: "sin-arroba" })).toBe("email");
    expect(invalid({ titularAge: "12" })).toBe("titularAge");
    expect(invalid({ requestId: "1" })).toBe("requestId");
    expect(parseLandingLead(null).ok).toBe(false);
  });

  it("reintentar el mismo pedido no duplica y nunca viaja como lead_id de Meta", async () => {
    const repo = new FakeRepo();
    const l = lead();
    expect((await ingestLead(repo, l, { autoAssign: false })).outcome).toBe("processed");
    expect((await ingestLead(repo, l, { autoAssign: false })).outcome).toBe("skipped_duplicate");
    const p = buildEventPayload({
      datasetId: "d", accessToken: "t", eventName: "e", eventId: "i", eventTimeSec: 1,
      userData: {}, leadId: l.metaLeadId,
    });
    expect(p.data[0].user_data).toEqual({});
  });
});
