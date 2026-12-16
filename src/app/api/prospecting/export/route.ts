import { NextResponse } from "next/server";
import { toErrorResponse } from "@/lib/auth/account";
import { requireProspecting } from "@/lib/prospecting/access";
import { applyCompanyFilter, parseCompanyFilter, scopeCompanyFilterToRole } from "@/lib/prospecting/company-filter";
import { STAGE_LABELS, type CompanyStage } from "@/lib/prospecting/stages";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_ROWS = 5000;

function csvCell(v: unknown): string {
  if (v == null) return "";
  let s = String(v);
  // Evita inyección de fórmulas al abrir el CSV en Excel/Sheets.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// Exporta a CSV la vista filtrada de /empresas (mismo filtro que la página). Solo admin.
export async function GET(req: Request) {
  try {
    const ctx = await requireProspecting("admin");
    const params = Object.fromEntries(new URL(req.url).searchParams.entries());
    const filter = scopeCompanyFilterToRole(parseCompanyFilter(params), ctx.role, ctx.userId);

    const base = ctx.supabase
      .from("companies")
      .select("name, category, city, province, phone_e164, website, best_email, best_email_status, employees_est, reviews, rating, priority, stage, next_followup_at")
      .eq("account_id", ctx.accountId);
    const { data, error } = await applyCompanyFilter(base, filter)
      .order("priority", { ascending: false })
      .limit(MAX_ROWS);
    if (error) {
      console.error("[prospecting] export:", error);
      return NextResponse.json({ error: "No se pudo completar la operación" }, { status: 400 });
    }

    const header = ["Empresa", "Rubro", "Ciudad", "Provincia", "Teléfono", "Web", "Correo", "Estado correo", "Empleados", "Reseñas", "Puntaje", "Prioridad", "Etapa", "Seguimiento"];
    const lines = [header.join(",")];
    for (const r of data ?? []) {
      lines.push(
        [
          r.name, r.category, r.city, r.province, r.phone_e164, r.website, r.best_email, r.best_email_status,
          r.employees_est, r.reviews, r.rating, r.priority, STAGE_LABELS[r.stage as CompanyStage] ?? r.stage,
          r.next_followup_at,
        ].map(csvCell).join(","),
      );
    }
    const day = new Date().toISOString().slice(0, 10);
    return new NextResponse("\uFEFF" + lines.join("\r\n"), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="empresas-${day}.csv"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
