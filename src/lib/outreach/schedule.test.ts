import { describe, expect, it } from "vitest";
import { inSendWindow, nextGap, rampLimit } from "./schedule";

describe("ventana de envío (hora AR)", () => {
  it("lunes 10:00 AR → sí", () => {
    expect(inSendWindow(new Date("2026-12-14T13:00:00Z"))).toBe(true);
  });
  it("lunes 8:59 AR → no", () => {
    expect(inSendWindow(new Date("2026-12-14T11:59:00Z"))).toBe(false);
  });
  it("viernes 17:59 AR → sí; 18:00 → no", () => {
    expect(inSendWindow(new Date("2026-12-18T20:59:00Z"))).toBe(true);
    expect(inSendWindow(new Date("2026-12-18T21:00:00Z"))).toBe(false);
  });
  it("sábado al mediodía → no", () => {
    expect(inSendWindow(new Date("2026-12-19T15:00:00Z"))).toBe(false);
  });
  it("lunes 01:00 UTC es domingo 22:00 AR → no", () => {
    expect(inSendWindow(new Date("2026-12-14T01:00:00Z"))).toBe(false);
  });
});

describe("rampa de calentamiento", () => {
  const now = new Date("2026-12-20T12:00:00Z");
  it("sin envíos reales arranca en 10", () => {
    expect(rampLimit(40, null, now)).toBe(10);
  });
  it("sube 2 por día", () => {
    expect(rampLimit(40, new Date("2026-12-15T12:00:00Z"), now)).toBe(20);
  });
  it("no pasa el tope", () => {
    expect(rampLimit(40, new Date("2026-10-01T12:00:00Z"), now)).toBe(40);
  });
  it("un tope chico manda", () => {
    expect(rampLimit(5, null, now)).toBe(5);
  });
});

describe("espaciado", () => {
  it("queda entre 4 y 11 minutos", () => {
    const now = new Date("2026-12-14T13:00:00Z");
    expect(nextGap(now, () => 0).getTime() - now.getTime()).toBe(4 * 60_000);
    expect(nextGap(now, () => 1).getTime() - now.getTime()).toBe(11 * 60_000);
  });
});
