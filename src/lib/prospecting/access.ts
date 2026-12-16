// Puerta del módulo Empresas para las rutas API: rol mínimo + módulo
// habilitado. La RLS (057) sigue siendo el muro de los datos; esto evita que
// un asesor sin el módulo dispare búsquedas pagas en treg.

import { ForbiddenError, requireRole, type AccountContext } from "@/lib/auth/account";
import { effectiveModules } from "@/lib/auth/modules";
import type { AccountRole } from "@/lib/auth/roles";

export async function requireProspecting(min: AccountRole = "agent"): Promise<AccountContext> {
  const ctx = await requireRole(min);
  if (ctx.role === "owner" || ctx.role === "admin") return ctx;
  const { data } = await ctx.supabase
    .from("profiles")
    .select("allowed_modules")
    .eq("user_id", ctx.userId)
    .maybeSingle();
  const allowed = (data?.allowed_modules as string[] | null | undefined) ?? null;
  if (!effectiveModules(ctx.role, allowed).includes("empresas")) {
    throw new ForbiddenError("No tenés habilitado el módulo Empresas");
  }
  return ctx;
}

/** Traza best effort en activity_log (no bloquea la respuesta). */
export async function logCompanyActivity(
  ctx: AccountContext,
  companyId: string,
  action: string,
  meta: Record<string, unknown> = {},
  dealId: string | null = null,
) {
  await ctx.supabase
    .from("activity_log")
    .insert({ account_id: ctx.accountId, user_id: ctx.userId, company_id: companyId, deal_id: dealId, action, meta })
    .then(
      () => {},
      () => {},
    );
}
