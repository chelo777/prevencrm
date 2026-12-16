import { describe, expect, it } from "vitest";
import { dedupeDrafts, pickBestEmail } from "./repository";
import type { CompanyDraft } from "./maps";

const d = (placeId: string, phoneDigits: string | null): CompanyDraft => ({
  placeId, name: placeId, category: null, address: null, city: null, province: null,
  phoneE164: phoneDigits ? `+${phoneDigits}` : null, phoneDigits, phoneValid: true,
  website: null, domain: null, rating: null, reviews: 0, isClaimed: false,
});

describe("dedupeDrafts", () => {
  it("saca repetidos por place_id y por teléfono dentro de la tanda", () => {
    const out = dedupeDrafts([d("a", "541"), d("a", "542"), d("b", "541"), d("c", null), d("e", null)]);
    expect(out.map((x) => x.placeId)).toEqual(["a", "c", "e"]);
  });
});

describe("pickBestEmail", () => {
  it("verificado gana; a igual estado, rol antes que persona", () => {
    expect(pickBestEmail([
      { email: "juan@x.com", verifyStatus: "valid", kind: "person" },
      { email: "info@x.com", verifyStatus: "valid", kind: "role" },
      { email: "rrhh@x.com", verifyStatus: "unknown", kind: "role" },
    ])).toEqual({ email: "info@x.com", status: "valid" });
  });
  it("sin correos → none", () => {
    expect(pickBestEmail([])).toEqual({ email: null, status: "none" });
  });
  it("si solo hay inválidos, lo informa como inválido", () => {
    expect(pickBestEmail([{ email: "a@x.com", verifyStatus: "invalid", kind: "role" }])).toEqual({ email: "a@x.com", status: "invalid" });
  });
});

describe("dedupeDrafts con teléfonos inválidos", () => {
  it("un teléfono inválido repetido no se toma como duplicado", () => {
    const bad = (placeId: string): CompanyDraft => ({ ...d(placeId, "123"), phoneValid: false });
    expect(dedupeDrafts([bad("x"), bad("y")]).map((r) => r.placeId)).toEqual(["x", "y"]);
  });
});
