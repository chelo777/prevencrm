import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { convertCompany } from "./convert";
import { effectiveModules } from "@/lib/auth/modules";

describe("convertCompany", () => {
  it("si ya es oportunidad no toca la base y devuelve la existente (idempotente)", async () => {
    const admin = new Proxy({}, { get: () => { throw new Error("no debería consultar la base"); } }) as unknown as SupabaseClient;
    const r = await convertCompany(admin, "acc", "u1", {
      id: "c1", name: "X", phone_e164: null, best_email: null,
      deal_id: "d1", contact_id: "k1", assigned_agent_id: null, stage: "respondio",
    });
    expect(r).toEqual({ dealId: "d1", contactId: "k1", created: false });
  });
});

describe("módulo empresas", () => {
  it("admin lo ve; un asesor nuevo no (hay que habilitarlo)", () => {
    expect(effectiveModules("admin", null)).toContain("empresas");
    expect(effectiveModules("agent", null)).not.toContain("empresas");
    expect(effectiveModules("agent", ["leads", "empresas"])).toContain("empresas");
  });
});
