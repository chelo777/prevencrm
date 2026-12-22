import { beforeEach, describe, expect, it, vi } from "vitest";

const { ingest, sources, sendWeb, background } = vi.hoisted(() => ({
  ingest: vi.fn(),
  sources: vi.fn(),
  sendWeb: vi.fn(),
  background: [] as Promise<unknown>[],
}));
// after(): en producción corre tras responder; acá se junta para esperarlo.
vi.mock("next/server", async (orig) => ({
  ...(await orig<typeof import("next/server")>()),
  after: (task: () => Promise<unknown>) => void background.push(task()),
}));
vi.mock("@/lib/automations/admin-client", () => ({
  supabaseAdmin: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { contact_id: "c1" } }) }) }),
    }),
  }),
}));
vi.mock("@/lib/leads/web-capi", async (orig) => ({
  ...(await orig<typeof import("@/lib/leads/web-capi")>()),
  sendWebLead: sendWeb,
}));
vi.mock("@/lib/leads/ingest", () => ({ ingestLead: ingest }));
vi.mock("@/lib/push/lead-alerts", () => ({ notifyNewLeads: vi.fn() }));
vi.mock("@/lib/leads/repository", () => ({
  createLeadRepository: () => ({}),
  metaSourceAsLeadSource: (s: unknown) => s,
  loadActiveMetaApiSources: sources,
}));
import { OPTIONS, POST } from "./route";

const ORIGIN = "https://asesoresprevencion.com.ar";
const valid = {
  requestId: "3f0c8a52-6a53-4a0e-9d0e-0d6f3c1b2a11", nombre: "Persona Prueba",
  email: "prueba@example.com", telephoneArea: "351", telephoneNumber: "5550000",
  workTypeId: "1", codigoPostal: "5000", localidad: "Córdoba", provincia: "Córdoba", titularAge: "34",
};
let ip = 0;
const post = (body: unknown, origin = ORIGIN, addr = `10.0.0.${++ip}`) =>
  POST(new Request("http://x/api/external/leads", {
    method: "POST", headers: { origin, "x-forwarded-for": addr }, body: JSON.stringify(body),
  }));

beforeEach(() => {
  ingest.mockReset().mockResolvedValue({ outcome: "processed" });
  sources.mockReset().mockResolvedValue([{ id: "s1", accountId: "a1", autoAssign: true }]);
  vi.stubEnv("LANDING_LEAD_SOURCE_ID", "s1");
});

describe("POST /api/external/leads", () => {
  it("guarda un pedido válido", async () => {
    const res = await post(valid);
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(ingest).toHaveBeenCalledOnce();
  });
  it("rechaza otros orígenes", async () => {
    expect((await post(valid, "https://otro.com")).status).toBe(403);
    expect((await OPTIONS(new Request("http://x", { headers: { origin: "https://otro.com" } }))).status).toBe(403);
    expect(ingest).not.toHaveBeenCalled();
  });
  it("no guarda datos inválidos ni bots", async () => {
    expect((await post({ ...valid, email: "x" })).status).toBe(400);
    expect((await post({ ...valid, website: "spam" })).status).toBe(200);
    expect(ingest).not.toHaveBeenCalled();
  });
  it("apagada si falta configurar la fuente", async () => {
    vi.stubEnv("LANDING_LEAD_SOURCE_ID", "");
    expect((await post(valid)).status).toBe(503);
  });
  it("informa el error si no pudo guardar", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    ingest.mockRejectedValue(new Error("db"));
    expect((await post(valid)).status).toBe(500);
  });
  it("le avisa a Meta con el código del pedido y solo datos de contacto", async () => {
    ingest.mockResolvedValue({ outcome: "processed", leadId: "lead-1" });
    sendWeb.mockReset().mockResolvedValue("sent");
    const res = await post({
      ...valid,
      fbp: "fb.1.1700000000000.123",
      sourceUrl: `${ORIGIN}/?utm_campaign=x`,
    });
    expect(res.status).toBe(200);
    await Promise.all(background);
    const sent = sendWeb.mock.calls[0][1];
    expect(sent).toMatchObject({
      accountId: "a1",
      leadId: "lead-1",
      requestId: valid.requestId,
      contact: {
        email: valid.email,
        name: valid.nombre,
        externalId: "c1",
        city: "Córdoba",
        zip: "5000",
      },
      signals: { fbp: "fb.1.1700000000000.123", fbc: null, sourceUrl: `${ORIGIN}/` },
    });
    // Nada del formulario más allá de la ubicación.
    expect(Object.keys(sent.contact).sort()).toEqual(
      ["city", "email", "externalId", "name", "phone", "zip"],
    );
  });
  it("si el aviso a Meta falla, el pedido igual queda guardado", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    ingest.mockResolvedValue({ outcome: "processed", leadId: "lead-1" });
    sendWeb.mockReset().mockRejectedValue(new Error("meta caída"));
    expect((await post(valid)).status).toBe(200);
  });
  it("limita los pedidos por IP", async () => {
    for (let i = 0; i < 10; i++) await post(valid, ORIGIN, "9.9.9.9");
    expect((await post(valid, ORIGIN, "9.9.9.9")).status).toBe(429);
  });
});
