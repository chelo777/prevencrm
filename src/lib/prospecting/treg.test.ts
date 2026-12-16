import { describe, expect, it } from "vitest";
import { classifyTregError, createHttpTregClient } from "./treg";

function fakeFetch(status: number, body: string, headers: Record<string, string> = {}) {
  const seen: { url?: string; init?: RequestInit } = {};
  const impl = (async (url: string, init: RequestInit) => {
    seen.url = url;
    seen.init = init;
    return new Response(body, { status, headers });
  }) as unknown as typeof fetch;
  return { impl, seen };
}

describe("classifyTregError", () => {
  it("distingue sin saldo de tope por llamada", () => {
    expect(classifyTregError(402, '{"error":"insufficient_balance"}')).toBe("no_balance");
    expect(classifyTregError(402, '{"error":"route_max_cost"}')).toBe("over_cap");
  });
  it("parámetros inválidos y reintentables", () => {
    expect(classifyTregError(400, "catalog_parameter_invalid")).toBe("bad_params");
    expect(classifyTregError(422, "invalid_identity")).toBe("bad_params");
    expect(classifyTregError(429, "share_busy")).toBe("retryable");
    expect(classifyTregError(503, "")).toBe("retryable");
  });
  it("403 funds_required es falta de saldo; otro 403 es permiso", () => {
    expect(classifyTregError(403, "funds_required")).toBe("no_balance");
    expect(classifyTregError(403, "nope")).toBe("unauthorized");
  });
});

describe("createHttpTregClient", () => {
  it("sin token no llama y devuelve not_configured", async () => {
    const { impl, seen } = fakeFetch(200, "{}");
    const r = await createHttpTregClient({ token: undefined, fetchImpl: impl }).call("x", {});
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("not_configured");
    expect(seen.url).toBeUndefined();
  });

  it("manda headers de auth y tope, y lee costo e id", async () => {
    const { impl, seen } = fakeFetch(200, '{"output":{"places":[]}}', {
      "x-treg-cost-micro": "1400",
      "x-treg-call-id": "abc",
      "x-treg-served-by": "dataforseo",
    });
    const r = await createHttpTregClient({ token: "t", org: "o", fetchImpl: impl }).call(
      "treg.google.serp.maps",
      { q: "x" },
      { maxCostUsd: 0.02 },
    );
    expect(seen.url).toBe("https://treg.to/call/treg.google.serp.maps");
    const h = seen.init?.headers as Record<string, string>;
    expect(h["X-Treg-Token"]).toBe("t");
    expect(h["X-Treg-Org"]).toBe("o");
    expect(h["X-Treg-Route-Max-Cost"]).toBe("0.02");
    expect(JSON.parse(String(seen.init?.body))).toEqual({ q: "x" });
    expect(r).toMatchObject({ ok: true, costMicro: 1400, callId: "abc", servedBy: "dataforseo" });
  });

  it("402 sin saldo → no_balance con mensaje claro", async () => {
    const { impl } = fakeFetch(402, '{"error":"insufficient_balance"}');
    const r = await createHttpTregClient({ token: "t", fetchImpl: impl }).call("x", {});
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe("no_balance");
      expect(r.message).toMatch(/saldo/);
    }
  });

  it("falla de red → retryable", async () => {
    const impl = (async () => {
      throw new Error("boom");
    }) as unknown as typeof fetch;
    const r = await createHttpTregClient({ token: "t", fetchImpl: impl }).call("x", {});
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("retryable");
  });

  it("cuerpo no JSON → unknown", async () => {
    const { impl } = fakeFetch(200, "<html>");
    const r = await createHttpTregClient({ token: "t", fetchImpl: impl }).call("x", {});
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("unknown");
  });
});
