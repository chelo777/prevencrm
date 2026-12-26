import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { runActionSteps } from "./action-cycle";
import { runAutoEnroll } from "./auto-enroll";
import { exitReason, hasDueWork } from "./send-cycle";
import { validateSequence } from "./sequence-model";
import { SEQUENCE_TEMPLATES } from "./templates";

const from = vi.fn(() => {
  throw new Error("no tenía que tocar la base");
});
const admin = { from } as unknown as SupabaseClient;
const SUNDAY = new Date("2026-12-20T15:00:00Z");

describe("exitReason", () => {
  it("corta por empresa borrada, baja, correo inválido y etapa", () => {
    expect(exitReason(null, false, null)?.reason).toBe("empresa_borrada");
    expect(exitReason({ stage: "nuevo" }, true, "valid")?.status).toBe("unsubscribed");
    expect(exitReason({ stage: "nuevo" }, false, "invalid")?.status).toBe("bounced");
    for (const stage of ["respondio", "reunion", "cliente", "descartado"]) {
      expect(exitReason({ stage }, false, "valid")?.reason).toBe(`etapa_${stage}`);
    }
  });
  it("sigue con empresas nuevas o contactadas", () => {
    expect(exitReason({ stage: "nuevo" }, false, "valid")).toBeNull();
    expect(exitReason({ stage: "contactado" }, false, null)).toBeNull();
  });
});

describe("cuándo no corre", () => {
  it("la inscripción automática nunca corre en modo prueba", async () => {
    expect(await runAutoEnroll(admin, { testMode: true })).toEqual({ enrolled: 0, reason: "modo_prueba" });
  });
  it("ni inscripción ni tareas fuera del horario hábil", async () => {
    expect((await runAutoEnroll(admin, { testMode: false }, SUNDAY)).reason).toBe("fuera_de_horario");
    expect(await runActionSteps(admin, { testMode: false }, SUNDAY)).toEqual({ tasks: 0, stages: 0, skipped: 0, stopped: 0 });
    expect(from).not.toHaveBeenCalled();
  });
});

describe("hasDueWork", () => {
  const fake = (res: unknown) => {
    const q = { select: () => q, or: () => q, limit: () => Promise.resolve(res) };
    return { from: () => q } as unknown as SupabaseClient;
  };
  it("frena solo si no hay nada vencido; ante un error corre igual", async () => {
    expect(await hasDueWork(fake({ data: [], error: null }))).toBe(false);
    expect(await hasDueWork(fake({ data: [{ id: "1" }], error: null }))).toBe(true);
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    expect(await hasDueWork(fake({ data: null, error: { message: "x" } }))).toBe(true);
  });
});

describe("plantillas", () => {
  it("todas se pueden guardar tal como vienen", () => {
    for (const t of SEQUENCE_TEMPLATES) expect(validateSequence({ name: t.name, steps: t.steps })).toMatchObject({ ok: true });
  });
});
