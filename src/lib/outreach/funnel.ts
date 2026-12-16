// Embudo de prospección por correo para /empresas. Conteos head:true sobre
// companies (columnas outreach_* de la 059): sin traer filas.

import type { SupabaseClient } from "@supabase/supabase-js";

export interface OutreachFunnel {
  enrolled: number;
  emailed: number;
  replied: number;
  opportunities: number;
  clients: number;
  bouncedOrUnsub: number;
}

export async function loadOutreachFunnel(
  supabase: SupabaseClient,
  accountId: string,
  scope: { isAdmin: boolean; userId: string },
): Promise<OutreachFunnel | null> {
  const base = () => {
    let q = supabase
      .from("companies")
      .select("id", { count: "exact", head: true })
      .eq("account_id", accountId)
      .not("outreach_status", "is", null);
    if (!scope.isAdmin) q = q.eq("assigned_agent_id", scope.userId);
    return q;
  };
  const [enrolled, emailed, replied, opps, clients, bad] = await Promise.all([
    base(),
    base().gte("outreach_sent", 1),
    base().eq("outreach_status", "replied"),
    base().not("deal_id", "is", null),
    base().eq("stage", "cliente"),
    base().in("outreach_status", ["bounced", "unsubscribed"]),
  ]);
  if (enrolled.error) return null; // 059 sin aplicar
  return {
    enrolled: enrolled.count ?? 0,
    emailed: emailed.count ?? 0,
    replied: replied.count ?? 0,
    opportunities: opps.count ?? 0,
    clients: clients.count ?? 0,
    bouncedOrUnsub: bad.count ?? 0,
  };
}
