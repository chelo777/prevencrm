// ============================================================
// Convertir una empresa en oportunidad: contacto + deal en el embudo
// "Corporativo". Idempotente: si ya tiene deal, devuelve ese.
// Corre con service role (los inserts de contacts/deals exigen user_id =
// quien convierte y el embudo puede no existir aún); el permiso sobre la
// empresa se valida ANTES, bajo RLS, en el endpoint.
// ============================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import { findExistingContact } from "@/lib/contacts/dedupe";

export const CORPORATE_PIPELINE_NAME = "Corporativo";
export const CORPORATE_STAGES = [
  { name: "Nuevo contacto", color: "#3b82f6" },
  { name: "Reunión", color: "#8b5cf6" },
  { name: "Propuesta enviada", color: "#f59e0b" },
  { name: "Ganado", color: "#22c55e" },
  { name: "Perdido", color: "#ef4444" },
] as const;

const DEAL_CURRENCY = "ARS";

export async function ensureCorporatePipeline(
  admin: SupabaseClient,
  accountId: string,
  userId: string,
): Promise<{ pipelineId: string; firstStageId: string }> {
  const { data: existing, error } = await admin
    .from("pipelines")
    .select("id")
    .eq("account_id", accountId)
    .eq("name", CORPORATE_PIPELINE_NAME)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw error;

  let pipelineId = existing?.id as string | undefined;
  if (!pipelineId) {
    const { data: created, error: e2 } = await admin
      .from("pipelines")
      .insert({ account_id: accountId, user_id: userId, name: CORPORATE_PIPELINE_NAME })
      .select("id")
      .single();
    if (e2) throw e2;
    pipelineId = created.id as string;
  }

  const { data: stages, error: e3 } = await admin
    .from("pipeline_stages")
    .select("id, position")
    .eq("pipeline_id", pipelineId)
    .order("position", { ascending: true });
  if (e3) throw e3;

  if (!stages || stages.length === 0) {
    const { data: created, error: e4 } = await admin
      .from("pipeline_stages")
      .insert(CORPORATE_STAGES.map((s, i) => ({ pipeline_id: pipelineId, name: s.name, color: s.color, position: i })))
      .select("id, position");
    if (e4) throw e4;
    const first = [...(created ?? [])].sort((a, b) => a.position - b.position)[0];
    return { pipelineId, firstStageId: first.id as string };
  }
  return { pipelineId, firstStageId: stages[0].id as string };
}

export interface ConvertibleCompany {
  id: string;
  name: string;
  phone_e164: string | null;
  best_email: string | null;
  deal_id: string | null;
  contact_id: string | null;
  assigned_agent_id: string | null;
  stage: string;
}

export class ConvertConflictError extends Error {}

/**
 * ¿El contacto tiene oportunidades de OTRO asesor? Reusarlo le daría a quien
 * convierte un deal sobre un contacto (p. ej. un lead de Meta) que no le toca.
 */
async function contactBelongsToSomeoneElse(admin: SupabaseClient, accountId: string, contactId: string, userId: string) {
  const { data, error } = await admin
    .from("deals")
    .select("id")
    .eq("account_id", accountId)
    .eq("contact_id", contactId)
    .not("assigned_agent_id", "is", null)
    .neq("assigned_agent_id", userId)
    .limit(1);
  if (error) throw error;
  return (data?.length ?? 0) > 0;
}

export async function convertCompany(
  admin: SupabaseClient,
  accountId: string,
  userId: string,
  company: ConvertibleCompany,
  opts: { isAdmin?: boolean } = {},
): Promise<{ dealId: string; contactId: string; created: boolean }> {
  if (company.deal_id && company.contact_id) {
    return { dealId: company.deal_id, contactId: company.contact_id, created: false };
  }

  // Contacto: reusar por teléfono si ya existe en la cuenta.
  let contactId = company.contact_id;
  const phone = company.phone_e164 ?? "";
  if (!contactId && phone) {
    const found = await findExistingContact(admin, accountId, phone);
    if (found) {
      if (!opts.isAdmin && (await contactBelongsToSomeoneElse(admin, accountId, found.id, userId))) {
        throw new ConvertConflictError("Ese teléfono ya es un contacto de otro asesor. Pedile a un admin que la convierta.");
      }
      contactId = found.id;
    }
  }
  if (!contactId) {
    const { data, error } = await admin
      .from("contacts")
      .insert({
        account_id: accountId,
        user_id: userId,
        phone,
        name: company.name,
        company: company.name,
        email: company.best_email,
      })
      .select("id")
      .single();
    if (error) {
      if (error.code === "23505" && phone) {
        const again = await findExistingContact(admin, accountId, phone);
        if (!again) throw error;
        contactId = again.id;
      } else {
        throw error;
      }
    } else {
      contactId = data.id as string;
    }
  }

  const { pipelineId, firstStageId } = await ensureCorporatePipeline(admin, accountId, userId);
  const owner = company.assigned_agent_id ?? userId;
  const { data: deal, error: dealErr } = await admin
    .from("deals")
    .insert({
      account_id: accountId,
      user_id: userId,
      pipeline_id: pipelineId,
      stage_id: firstStageId,
      contact_id: contactId,
      title: `Corporativo — ${company.name}`.slice(0, 200),
      value: 0,
      currency: DEAL_CURRENCY,
      status: "open",
      assigned_agent_id: owner,
      assigned_at: new Date().toISOString(),
    })
    .select("id")
    .single();
  if (dealErr) throw dealErr;

  // Solo se fija el deal si todavía no tenía (carrera con otra conversión).
  const nextStage = company.stage === "nuevo" || company.stage === "contactado" ? "respondio" : company.stage;
  const { data: updated, error: upErr } = await admin
    .from("companies")
    .update({ deal_id: deal.id, contact_id: contactId, stage: nextStage })
    .eq("id", company.id)
    .is("deal_id", null)
    .select("id");
  if (upErr) throw upErr;
  if (!updated || updated.length === 0) {
    // Otro pedido ganó: borrar el deal recién creado y devolver el que quedó.
    await admin.from("deals").delete().eq("id", deal.id);
    const { data: cur } = await admin.from("companies").select("deal_id, contact_id").eq("id", company.id).single();
    return { dealId: cur?.deal_id as string, contactId: cur?.contact_id as string, created: false };
  }
  return { dealId: deal.id as string, contactId: contactId as string, created: true };
}
