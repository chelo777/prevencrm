import { describe, expect, it } from "vitest";
import { groupByRubro, normalizeRubro, pct, type SearchRow } from "./search-summary";

const s = (id: string, rubro: string, at: string, extra: Partial<SearchRow> = {}): SearchRow => ({
  id, rubro, zona: "Córdoba", found: 100, inserted: 50, duplicates: 50, cost_micro: 1400, created_at: at, ...extra,
});

describe("normalizeRubro", () => {
  it("ignora mayúsculas, acentos y espacios de más", () => {
    expect(normalizeRubro("  Software y  Tecnología ")).toBe("software y tecnologia");
    expect(normalizeRubro("Estudios contables")).toBe(normalizeRubro("estudios CONTABLES"));
  });
});

describe("groupByRubro", () => {
  it("junta el mismo rubro escrito distinto y suma sus números", () => {
    const g = groupByRubro([
      s("a", "estudios contables", "2026-12-16T19:09:00Z", { inserted: 99 }),
      s("b", "Estudios contables", "2026-12-16T19:11:00Z", { inserted: 13 }),
      s("c", "concesionarias", "2026-12-16T19:08:00Z"),
    ]);
    expect(g.map((x) => x.key)).toEqual(["estudios contables", "concesionarias"]);
    expect(g[0]).toMatchObject({ label: "Estudios contables", searches: 2, inserted: 112, found: 200, costMicro: 2800 });
    expect(g[0].searchIds.sort()).toEqual(["a", "b"]);
    expect(g[0].lastAt).toBe("2026-12-16T19:11:00Z");
  });

  it("descarta rubros vacíos", () => {
    expect(groupByRubro([s("a", "   ", "2026-12-16T19:00:00Z")])).toEqual([]);
  });
});

describe("pct", () => {
  it("redondea y no inventa 0 % sin base", () => {
    expect(pct(1, 3)).toBe(33);
    expect(pct(0, 0)).toBeNull();
  });
});
