import { NextResponse } from "next/server";
import { toErrorResponse } from "@/lib/auth/account";
import { logCompanyActivity, requireProspecting } from "@/lib/prospecting/access";

export const runtime = "nodejs";

// Datos que la vendedora corrige a mano: WhatsApp público, empleados y
// fecha de seguimiento. Solo se tocan los campos enviados.
export async function POST(req: Request) {
  try {
    const ctx = await requireProspecting("agent");
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const companyId = body?.companyId;
    if (typeof companyId !== "string") {
      return NextResponse.json({ error: "companyId es requerido" }, { status: 400 });
    }

    const patch: Record<string, unknown> = {};
    if (typeof body?.whatsappPublic === "boolean") patch.whatsapp_public = body.whatsappPublic;
    if (body && "employeesEst" in body) {
      const n = body.employeesEst;
      if (n === null) {
        patch.employees_est = null;
      } else if (typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 1_000_000) {
        patch.employees_est = n;
        patch.employees_source = "manual";
      } else {
        return NextResponse.json({ error: "employeesEst debe ser un entero o null" }, { status: 400 });
      }
    }
    if (body && "followupAt" in body) {
      const f = body.followupAt;
      if (f === null) patch.next_followup_at = null;
      else if (typeof f === "string" && !Number.isNaN(Date.parse(f))) patch.next_followup_at = new Date(f).toISOString();
      else return NextResponse.json({ error: "followupAt debe ser una fecha o null" }, { status: 400 });
    }
    if (Object.keys(patch).length === 0) {
      return NextResponse.json({ error: "Nada para actualizar" }, { status: 400 });
    }

    const { data, error } = await ctx.supabase
      .from("companies")
      .update(patch)
      .eq("id", companyId)
      .eq("account_id", ctx.accountId)
      .select("id");
    if (error) {
      console.error("[prospecting] update:", error);
      return NextResponse.json({ error: "No se pudo completar la operación" }, { status: 400 });
    }
    if (!data || data.length === 0) {
      return NextResponse.json({ error: "Sin permiso o empresa inexistente" }, { status: 403 });
    }
    await logCompanyActivity(ctx, companyId, "company_updated", { fields: Object.keys(patch) });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
