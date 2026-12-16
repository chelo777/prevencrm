// Aplicar una baja desde el enlace firmado (página /baja y one-click).

import { supabaseAdmin } from "@/lib/automations/admin-client";
import { stopEnrollment, logOutreachActivity } from "./send-cycle";
import { unsubscribeSecret, verifyUnsubscribeToken } from "./unsubscribe";

export async function lookupUnsubscribe(token: string): Promise<{ email: string } | null> {
  const secret = unsubscribeSecret();
  const id = secret ? verifyUnsubscribeToken(token, secret) : null;
  if (!id) return null;
  const { data } = await supabaseAdmin().from("outreach_enrollments").select("email").eq("id", id).maybeSingle();
  return data ? { email: data.email as string } : null;
}

export async function applyUnsubscribe(token: string): Promise<{ ok: boolean }> {
  const secret = unsubscribeSecret();
  const id = secret ? verifyUnsubscribeToken(token, secret) : null;
  if (!id) return { ok: false };
  const admin = supabaseAdmin();
  const { data: enr } = await admin
    .from("outreach_enrollments")
    .select("id, account_id, company_id, email, enrolled_by")
    .eq("id", id)
    .maybeSingle();
  if (!enr) return { ok: false };
  const email = (enr.email as string).toLowerCase();
  const { data: existing } = await admin
    .from("email_suppressions")
    .select("email")
    .eq("account_id", enr.account_id)
    .eq("email", email)
    .maybeSingle();
  await admin
    .from("email_suppressions")
    .upsert({ account_id: enr.account_id, email, reason: "unsubscribe" }, { onConflict: "account_id,email", ignoreDuplicates: true });
  await stopEnrollment(admin, id, "unsubscribed", "pidio_baja_por_enlace");
  if (!existing) {
    await logOutreachActivity(admin, enr.account_id as string, enr.enrolled_by as string, enr.company_id as string, "company_unsubscribed", { via: "enlace" });
  }
  return { ok: true };
}
