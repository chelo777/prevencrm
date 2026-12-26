import { describe, expect, it } from "vitest";
import { createThrottle } from "./throttle";

describe("createThrottle", () => {
  it("corre la primera vez, frena después y vuelve a correr al vencer", () => {
    const t = createThrottle(30);
    expect(t.due(0)).toBe(true);
    expect(t.due(1)).toBe(true); // sin done() (falló) reintenta
    t.done(0);
    expect(t.due(29 * 60_000)).toBe(false);
    expect(t.due(30 * 60_000)).toBe(true);
  });
});
