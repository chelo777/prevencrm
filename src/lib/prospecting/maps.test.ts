import { describe, expect, it } from "vitest";
import fixture from "./__fixtures__/maps-dataforseo.json";
import { companyDomain, mapPlace, mapPlacesResponse } from "./maps";

describe("mapPlacesResponse (forma dataforseo real)", () => {
  const rows = mapPlacesResponse(fixture);

  it("mapea las 3 filas", () => {
    expect(rows).toHaveLength(3);
  });

  it("toma nombre, rubro, ciudad, provincia, puntaje y reseñas", () => {
    expect(rows[0]).toMatchObject({
      placeId: "ChIJHyGZzwWjMpQRDMc5MvmUO1U",
      name: "Estudio Contable en Córdoba | Concepto Summa",
      category: "Empresa de contabilidad",
      city: "Córdoba",
      province: "Córdoba",
      rating: 5,
      reviews: 19,
      isClaimed: true,
      domain: "estudiocontableencordoba.com.ar",
    });
  });

  it("normaliza el teléfono con guiones de Maps", () => {
    expect(rows[1].phoneDigits).toBe("543514222633");
    expect(rows[1].phoneE164).toBe("+543514222633");
    expect(rows[1].phoneValid).toBe(true);
  });

  it("sin web queda sin dominio", () => {
    expect(rows[2].website).toBeNull();
    expect(rows[2].domain).toBeNull();
  });

  it("respuesta vacía o rara → []", () => {
    expect(mapPlacesResponse(null)).toEqual([]);
    expect(mapPlacesResponse({ output: {} })).toEqual([]);
  });

  it("descarta place_id repetidos dentro de la misma respuesta", () => {
    const dup = { output: { places: [fixture.output.places[0], fixture.output.places[0]] } };
    expect(mapPlacesResponse(dup)).toHaveLength(1);
  });
});

describe("mapPlace (forma genérica de otro proveedor)", () => {
  it("acepta name/website/rating numérico/reviews", () => {
    const d = mapPlace({
      place_id: "x1",
      name: "Constructora Sur",
      website: "https://www.constructorasur.com.ar/contacto",
      rating: "4.5",
      user_ratings_total: 40,
      phone_number: "0351 15-555-1234",
    });
    expect(d).toMatchObject({
      placeId: "x1",
      name: "Constructora Sur",
      domain: "constructorasur.com.ar",
      rating: 4.5,
      reviews: 40,
      isClaimed: false,
    });
  });

  it("sin place_id o sin nombre → null", () => {
    expect(mapPlace({ name: "x" })).toBeNull();
    expect(mapPlace({ place_id: "x" })).toBeNull();
    expect(mapPlace("x")).toBeNull();
  });
});

describe("companyDomain", () => {
  it("saca www y path", () => {
    expect(companyDomain("https://www.Empresa.com.ar/x?y")).toBe("empresa.com.ar");
    expect(companyDomain("empresa.com")).toBe("empresa.com");
  });
  it("descarta redes sociales y basura", () => {
    expect(companyDomain("https://www.facebook.com/empresa")).toBeNull();
    expect(companyDomain("https://m.facebook.com/empresa")).toBeNull();
    expect(companyDomain("https://linktr.ee/x")).toBeNull();
    expect(companyDomain("localhost")).toBeNull();
    expect(companyDomain("")).toBeNull();
  });
});

describe("safeHttpUrl", () => {
  it("solo http/https", async () => {
    const { safeHttpUrl } = await import("./maps");
    expect(safeHttpUrl("javascript:alert(1)")).toBeNull();
    expect(safeHttpUrl("data:text/html,x")).toBeNull();
    expect(safeHttpUrl("empresa.com.ar")).toBe("https://empresa.com.ar/");
    expect(safeHttpUrl("http://x.com/a")).toBe("http://x.com/a");
  });
  it("mapPlace descarta una web javascript:", () => {
    expect(mapPlace({ place_id: "z", name: "Z", url: "javascript:alert(1)" })?.website).toBeNull();
  });
});

describe("mapPlace acota puntaje y reseñas", () => {
  it("rating fuera de 0–5 → null; reseñas negativas → 0", () => {
    const r = mapPlace({ place_id: "q", name: "Q", rating: 10, reviews: -4 });
    expect(r?.rating).toBeNull();
    expect(r?.reviews).toBe(0);
    expect(mapPlace({ place_id: "q", name: "Q", rating: 4.56 })?.rating).toBe(4.6);
  });
});
