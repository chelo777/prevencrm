import { beforeEach, describe, expect, it, vi } from "vitest";

// Base simulada: una fila de landing_config y la fuente de la landing.
const db = vi.hoisted(() => ({
  row: null as null | { config: unknown; last_test: unknown; last_test_at: string | null; updated_at: string },
  reads: 0,
  failReads: false,
}));

vi.mock("@/lib/automations/admin-client", () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      const q = {
        select: () => q,
        eq: () => q,
        update: (patch: Record<string, unknown>) => {
          if (db.row) Object.assign(db.row, patch);
          return q;
        },
        maybeSingle: async () => {
          if (table === "lead_sources") return { data: { account_id: ACCOUNT }, error: null };
          db.reads += 1;
          if (db.failReads) return { data: null, error: { code: "PGRST205", message: "no existe" } };
          return { data: db.row, error: null };
        },
        then: (resolve: (v: unknown) => void) =>
          resolve({ data: db.row ? [{ account_id: ACCOUNT }] : [], error: null }),
      };
      return q;
    },
  }),
}));

import { DEFAULT_LANDING_CONFIG, toPublicConfig } from "@/lib/landing/config";
import { __resetLandingStoreForTests, invalidateLandingConfigCache } from "@/lib/landing/store";
import { createTestToken } from "@/lib/landing/test-token";
import { __resetRateLimitForTests } from "@/lib/rate-limit";
import { GET } from "./config/route";
import { OPTIONS, POST } from "./test-report/route";

const ACCOUNT = "3f0c8a52-6a53-4a0e-9d0e-0d6f3c1b2a11";
const ORIGIN = "https://asesoresprevencion.com.ar";
const saved = {
  ...DEFAULT_LANDING_CONFIG,
  meta: { enabled: true, pixelId: "9999999999999999", advancedMatching: true },
  ga4: { enabled: true, measurementId: "G-AB12CD34EF" },
};

const getConfig = (origin: string | null = ORIGIN) =>
  GET(new Request("http://x/api/external/landing/config", { headers: origin ? { origin } : {} }));
const report = (body: unknown, origin = ORIGIN) =>
  POST(
    new Request("http://x/api/external/landing/test-report", {
      method: "POST",
      headers: { origin },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
const goodReport = { source: "crm", tools: { meta: { loaded: true, ready: true } }, events: ["PageView"] };

beforeEach(() => {
  db.row = null;
  db.reads = 0;
  db.failReads = false;
  __resetLandingStoreForTests();
  __resetRateLimitForTests();
  vi.stubEnv("LANDING_LEAD_SOURCE_ID", "s1");
  vi.stubEnv("ENCRYPTION_KEY", "clave-de-prueba");
});

describe("GET /api/external/landing/config", () => {
  it("sin nada guardado entrega la configuración de fábrica", async () => {
    const res = await getConfig();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(toPublicConfig(DEFAULT_LANDING_CONFIG));
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(res.headers.get("cache-control")).toContain("max-age=60");
  });

  it("entrega lo guardado y solo lo activo", async () => {
    db.row = { config: saved, last_test: null, last_test_at: null, updated_at: "2026-12-21T00:00:00Z" };
    const body = await (await getConfig()).json();
    expect(body.meta).toEqual({ pixelId: "9999999999999999", advancedMatching: true });
    expect(body.ga4).toEqual({ measurementId: "G-AB12CD34EF" });
    expect(body.googleAds).toBeNull();
  });

  it("no habilita CORS a otros orígenes", async () => {
    const res = await getConfig("https://otro.com");
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("guarda en memoria: muchas visitas, una sola lectura a la base", async () => {
    db.row = { config: saved, last_test: null, last_test_at: null, updated_at: "x" };
    for (let i = 0; i < 5; i++) await getConfig();
    expect(db.reads).toBe(1);
    invalidateLandingConfigCache();
    await getConfig();
    expect(db.reads).toBe(2);
  });

  it("si la base falla (o falta la migración) no corta la medición", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    db.failReads = true;
    const res = await getConfig();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(toPublicConfig(DEFAULT_LANDING_CONFIG));
  });

  it("sin fuente configurada entrega la de fábrica", async () => {
    vi.stubEnv("LANDING_LEAD_SOURCE_ID", "");
    expect(await (await getConfig()).json()).toEqual(toPublicConfig(DEFAULT_LANDING_CONFIG));
    expect(db.reads).toBe(0);
  });
});

describe("POST /api/external/landing/test-report", () => {
  beforeEach(() => {
    db.row = { config: saved, last_test: null, last_test_at: null, updated_at: "x" };
  });

  it("guarda el informe de una prueba con token válido", async () => {
    const res = await report({ token: createTestToken(ACCOUNT, "clave-de-prueba"), report: goodReport });
    expect(res.status).toBe(200);
    expect(db.row?.last_test).toEqual(goodReport);
    expect(db.row?.last_test_at).toBeTruthy();
  });

  it("rechaza sin token, con token ajeno o vencido", async () => {
    expect((await report({ report: goodReport })).status).toBe(401);
    expect((await report({ token: createTestToken(ACCOUNT, "otra-clave"), report: goodReport })).status).toBe(401);
    const old = createTestToken(ACCOUNT, "clave-de-prueba", Date.now() - 60 * 60_000);
    expect((await report({ token: old, report: goodReport })).status).toBe(401);
    expect(db.row?.last_test).toBeNull();
  });

  it("rechaza otros orígenes, informes inválidos y cuerpos enormes", async () => {
    const token = createTestToken(ACCOUNT, "clave-de-prueba");
    expect((await report({ token, report: goodReport }, "https://otro.com")).status).toBe(403);
    expect((await OPTIONS(new Request("http://x", { headers: { origin: "https://otro.com" } }))).status).toBe(403);
    expect((await report({ token, report: { source: "x" } })).status).toBe(400);
    expect((await report("{no es json")).status).toBe(400);
    expect((await report({ token, report: goodReport, pad: "x".repeat(3000) })).status).toBe(413);
    expect(db.row?.last_test).toBeNull();
  });

  it("sin configuración guardada no hay dónde anotar la prueba", async () => {
    db.row = null;
    const res = await report({ token: createTestToken(ACCOUNT, "clave-de-prueba"), report: goodReport });
    expect(res.status).toBe(409);
  });
});
