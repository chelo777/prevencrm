import { describe, expect, it } from "vitest";

import { runLandingChecks } from "./checks";
import {
  DEFAULT_LANDING_CONFIG,
  normalizeLandingConfig,
  parseLandingConfig,
  parseLiveTestReport,
  toPublicConfig,
  type LandingConfig,
} from "./config";
import { liveTestRows } from "./live-test";
import { createTestToken, TEST_TOKEN_TTL_MS, verifyTestToken } from "./test-token";

const full: LandingConfig = {
  meta: { enabled: true, pixelId: "1234567890123456", advancedMatching: true },
  ga4: { enabled: true, measurementId: "G-AB12CD34EF" },
  googleAds: { enabled: true, conversionId: "AW-123456789", leadLabel: "AbCdEfGhIjK", contactLabel: "" },
  gtm: { enabled: false, containerId: "" },
  events: { lead: true, contact: true, formStep: false },
};

describe("configuración de la landing", () => {
  it("sin nada guardado queda la de fábrica (el píxel que ya estaba)", () => {
    expect(normalizeLandingConfig(null)).toEqual(DEFAULT_LANDING_CONFIG);
    expect(normalizeLandingConfig({ meta: "x", events: [] })).toEqual(DEFAULT_LANDING_CONFIG);
  });

  it("acepta una configuración completa y normaliza mayúsculas y espacios", () => {
    const res = parseLandingConfig({
      ...full,
      ga4: { enabled: true, measurementId: " g-ab12cd34ef " },
    });
    expect(res).toEqual({ ok: true, config: full });
  });

  it("una herramienta activada exige su ID con formato válido", () => {
    const bad = (patch: Partial<LandingConfig>) => {
      const res = parseLandingConfig({ ...full, ...patch });
      return res.ok ? null : res.field;
    };
    expect(bad({ meta: { enabled: true, pixelId: "", advancedMatching: false } })).toBe("meta.pixelId");
    expect(bad({ meta: { enabled: true, pixelId: "abc", advancedMatching: false } })).toBe("meta.pixelId");
    expect(bad({ ga4: { enabled: true, measurementId: "UA-123-1" } })).toBe("ga4.measurementId");
    expect(bad({ googleAds: { ...full.googleAds, conversionId: "123456789" } })).toBe("googleAds.conversionId");
    expect(bad({ googleAds: { ...full.googleAds, leadLabel: "a b<script>" } })).toBe("googleAds.leadLabel");
    expect(bad({ gtm: { enabled: true, containerId: "GTM" } })).toBe("gtm.containerId");
  });

  it("apagada puede quedar vacía, pero no con un ID inválido", () => {
    expect(parseLandingConfig({ ...full, ga4: { enabled: false, measurementId: "" } }).ok).toBe(true);
    expect(parseLandingConfig({ ...full, ga4: { enabled: false, measurementId: "<script>" } }).ok).toBe(false);
  });

  it("a la landing solo le llega lo activado", () => {
    const pub = toPublicConfig({ ...full, ga4: { enabled: false, measurementId: "G-AB12CD34EF" } });
    expect(pub.meta).toEqual({ pixelId: "1234567890123456", advancedMatching: true });
    expect(pub.ga4).toBeNull();
    expect(pub.gtm).toBeNull();
    expect(pub.googleAds?.leadLabel).toBe("AbCdEfGhIjK");
    expect(pub.events).toEqual(full.events);
  });
});

describe("token de la prueba en vivo", () => {
  const account = "3f0c8a52-6a53-4a0e-9d0e-0d6f3c1b2a11";
  const now = 1_800_000_000_000;

  it("vuelve a la cuenta que lo pidió", () => {
    const token = createTestToken(account, "secreto", now);
    expect(verifyTestToken(token, "secreto", now + 1000)).toBe(account);
  });

  it("no sirve vencido, con otra clave ni alterado", () => {
    const token = createTestToken(account, "secreto", now);
    expect(verifyTestToken(token, "secreto", now + TEST_TOKEN_TTL_MS + 1)).toBeNull();
    expect(verifyTestToken(token, "otra", now)).toBeNull();
    const other = token.replace(account, "aaaaaaaa-6a53-4a0e-9d0e-0d6f3c1b2a11");
    expect(verifyTestToken(other, "secreto", now)).toBeNull();
    // Alargar el vencimiento también invalida la firma.
    const [a, exp, sig] = token.split(".");
    expect(verifyTestToken(`${a}.${Number(exp) + 99_999}.${sig}`, "secreto", now)).toBeNull();
    for (const junk of ["", "a.b.c", 42, null, "x".repeat(500)]) {
      expect(verifyTestToken(junk, "secreto", now)).toBeNull();
    }
  });
});

describe("informe de la prueba en vivo", () => {
  it("acepta un informe bien formado y descarta lo que sobra", () => {
    const report = parseLiveTestReport({
      source: "crm",
      tools: { meta: { loaded: true, ready: true, extra: "x" }, otra: { loaded: true, ready: true } },
      events: ["PageView", "<img onerror=x>", 7],
      basura: true,
    });
    expect(report).toEqual({ source: "crm", tools: { meta: { loaded: true, ready: true } }, events: ["PageView"] });
  });

  it("rechaza informes mal formados", () => {
    expect(parseLiveTestReport(null)).toBeNull();
    expect(parseLiveTestReport({ source: "otro", tools: {} })).toBeNull();
    expect(parseLiveTestReport({ source: "crm", tools: { meta: { loaded: "si", ready: true } } })).toBeNull();
  });

  it("explica cada herramienta activada", () => {
    const rows = liveTestRows(full, {
      source: "crm",
      tools: { meta: { loaded: true, ready: true }, ga4: { loaded: false, ready: false } },
      events: ["PageView"],
    });
    const by = Object.fromEntries(rows.map((r) => [r.label, r.status]));
    expect(by).toEqual({
      "Configuración": "ok",
      "Píxel de Meta": "ok",
      "Google Analytics": "fail", // bloqueado
      "Google Ads": "fail", // activado pero la web no lo encendió
      "Eventos": "ok",
    });
  });

  it("avisa si la web no leyó el panel o no registró eventos", () => {
    const rows = liveTestRows(DEFAULT_LANDING_CONFIG, {
      source: "default",
      tools: { meta: { loaded: true, ready: false } },
      events: [],
    });
    expect(rows.map((r) => r.status)).toEqual(["warn", "warn", "warn"]);
  });
});

describe("comprobaciones del servidor", () => {
  const html = '<html><div id="root"></div></html>';
  const fetcher = (routes: Record<string, () => Response>) => async (url: string) => {
    const hit = Object.keys(routes).find((k) => url.includes(k));
    if (!hit) throw new Error("sin red");
    return routes[hit]();
  };
  const run = (config: LandingConfig, routes: Record<string, () => Response>, metaToken: string | null = "tok") =>
    runLandingChecks(config, { origin: "https://web.test", metaToken, fetcher: fetcher(routes) }).then((r) =>
      Object.fromEntries(r.map((c) => [c.id, c])),
    );

  it("todo en orden", async () => {
    const withGtm = { ...full, gtm: { enabled: true, containerId: "GTM-AB12CD3" } };
    const res = await run(withGtm, {
      "web.test": () => new Response(html),
      "graph.facebook.com": () => Response.json({ name: "Pixel LP", last_fired_time: "2026-12-20T15:00:00+0000" }),
      "gtm.js": () => new Response("js"),
    });
    expect(res.landing.status).toBe("ok");
    expect(res.meta.status).toBe("ok");
    expect(res.meta.detail).toContain("Pixel LP");
    expect(res.gtm.status).toBe("ok");
    // Analytics y Ads: Google no deja confirmar el ID desde afuera. No se afirma que exista.
    expect(res.ga4.status).toBe("info");
    expect(res.googleAds.status).toBe("info");
  });

  it("detecta un sitio caído y un contenedor mal copiado", async () => {
    const withGtm = { ...full, gtm: { enabled: true, containerId: "GTM-ZZZZ999" } };
    const res = await run(withGtm, {
      "web.test": () => new Response("x", { status: 502 }),
      "graph.facebook.com": () => Response.json({ error: { message: "no" } }, { status: 400 }),
      "gtm.js": () => new Response("", { status: 404 }),
    });
    expect(res.landing.status).toBe("fail");
    expect(res.meta.status).toBe("warn");
    expect(res.gtm.status).toBe("fail");
  });

  it("avisa lo que no puede confirmar: sin token, sin eventos, sin etiqueta, sin red", async () => {
    const noLabel = { ...full, googleAds: { ...full.googleAds, leadLabel: "" } };
    const res = await run(noLabel, {}, null);
    expect(res.landing.status).toBe("fail"); // sin red
    expect(res.meta.status).toBe("warn"); // sin token
    expect(res.googleAds.status).toBe("warn"); // falta la etiqueta
    expect(res.googleAds.detail).toContain("etiqueta");
    expect(res.gtm.status).toBe("off");

    const quiet = await run(full, {
      "web.test": () => new Response("otra página"),
      "graph.facebook.com": () => Response.json({ name: "Nuevo" }),
    });
    expect(quiet.landing.status).toBe("warn");
    expect(quiet.meta.status).toBe("warn");
    expect(quiet.meta.detail).toContain("todavía no recibió");
  });

  it("no manda el token de Meta a ningún otro lado", async () => {
    const seen: string[] = [];
    await runLandingChecks(full, {
      origin: "https://web.test",
      metaToken: "tok-secreto",
      fetcher: async (url) => {
        seen.push(url);
        return new Response(html);
      },
    });
    const withToken = seen.filter((u) => u.includes("tok-secreto"));
    expect(withToken).toHaveLength(1);
    expect(withToken[0].startsWith("https://graph.facebook.com/")).toBe(true);
  });
});
