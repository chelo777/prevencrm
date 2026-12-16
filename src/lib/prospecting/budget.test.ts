import { describe, expect, it } from "vitest";
import { canSpend, dailyCapUsd, startOfArgentinaDayIso } from "./budget";
import { followupForStage } from "./stages";

describe("budget", () => {
  it("tope por env con default", () => {
    expect(dailyCapUsd(undefined)).toBe(2);
    expect(dailyCapUsd("0.5")).toBe(0.5);
    expect(dailyCapUsd("x")).toBe(2);
    expect(dailyCapUsd("-1")).toBe(2);
  });
  it("canSpend respeta el tope incluida la estimación", () => {
    expect(canSpend(1_990_000, 2, 10_000)).toBe(true);
    expect(canSpend(1_990_000, 2, 20_000)).toBe(false);
    expect(canSpend(0, 0)).toBe(true);
    expect(canSpend(1, 0)).toBe(false);
  });
  it("el día arranca a las 00:00 de Argentina (03:00 UTC)", () => {
    expect(startOfArgentinaDayIso(new Date("2026-12-16T15:00:00Z"))).toBe("2026-12-16T03:00:00.000Z");
    // 01:00 UTC del 17 todavía es 22:00 del 16 en Argentina.
    expect(startOfArgentinaDayIso(new Date("2026-12-17T01:00:00Z"))).toBe("2026-12-16T03:00:00.000Z");
  });
});

describe("followupForStage", () => {
  const now = new Date("2026-12-16T12:00:00Z");
  it("contactado agenda a 3 días; cierre anula; resto no toca", () => {
    expect(followupForStage("contactado", now)).toBe("2026-12-19T12:00:00.000Z");
    expect(followupForStage("cliente", now)).toBeNull();
    expect(followupForStage("descartado", now)).toBeNull();
    expect(followupForStage("reunion", now)).toBeUndefined();
  });
});
