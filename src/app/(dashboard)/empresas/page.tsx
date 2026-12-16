import { Building2, Download } from "lucide-react";
import { getCurrentAccount } from "@/lib/auth/account";
import { hasMinRole } from "@/lib/auth/roles";
import {
  applyCompanyFilter,
  hasActiveCompanyFilters,
  parseCompanyFilter,
  scopeCompanyFilterToRole,
} from "@/lib/prospecting/company-filter";
import { dailyCapUsd, microToUsd, startOfArgentinaDayIso } from "@/lib/prospecting/budget";
import { endOfArgentinaDayIso } from "@/lib/prospecting/company-filter";
import { CompanyFilters } from "./company-filters";
import { CompanyList, type CompanyRow } from "./company-list";
import { SearchDialog } from "./search-dialog";
import { SearchSummary } from "./search-summary";
import { loadSearchSummary } from "@/lib/prospecting/search-summary";
import { BulkEnrollDialog } from "./bulk-enroll-dialog";
import { OutreachStatus } from "./outreach-status";
import { OutreachFunnelView } from "./outreach-funnel";
import { loadOutreachFunnel } from "@/lib/outreach/funnel";

export const dynamic = "force-dynamic";

// Bandeja de empresas para planes corporativos (prospección con treg).
// Server component: aplica el filtro de la URL (el mismo módulo que usa el
// export CSV) acotado por rol, pagina en el servidor y trae columnas mínimas
// (egress de Supabase Free). La ficha y las acciones son cliente.

const PER_PAGE = 25;
const LIST_COLUMNS =
  "id, name, category, city, phone_e164, best_email, best_email_status, employees_est, reviews, priority, stage, assigned_agent_id, next_followup_at, enrich_status, outreach_status, outreach_sequence_id, outreach_sent, outreach_next_at";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function EmpresasPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const { supabase, accountId, userId, role } = await getCurrentAccount();
  const isAdmin = hasMinRole(role, "admin");
  const filter = scopeCompanyFilterToRole(parseCompanyFilter(params), role, userId);
  const pageNum = Math.max(1, Number.parseInt(String(params.pagina ?? "1"), 10) || 1);
  const from = (pageNum - 1) * PER_PAGE;

  const scoped = () => {
    let q = supabase.from("companies").select("id", { count: "exact", head: true }).eq("account_id", accountId);
    if (!isAdmin) q = q.eq("assigned_agent_id", userId);
    return q;
  };

  let listBase = supabase.from("companies").select(LIST_COLUMNS, { count: "exact" }).eq("account_id", accountId);
  listBase = applyCompanyFilter(listBase, filter);
  const listQ = listBase
    .order("priority", { ascending: false })
    .order("created_at", { ascending: false })
    .range(from, from + PER_PAGE - 1);

  let eligibleBase = supabase
    .from("companies")
    .select("id", { count: "exact", head: true })
    .eq("account_id", accountId)
    .eq("best_email_status", "valid");
  eligibleBase = applyCompanyFilter(eligibleBase, filter);
  const eligibleQ = eligibleBase;
  // Fuera del Promise.all de abajo: sumarla ahí hace que TS se rinda con la inferencia.
  const eligibleCountP: Promise<number> = Promise.resolve(eligibleQ).then((r) => r.count ?? 0, () => 0);

  const [summary, listRes, totalRes, validRes, contactedRes, dueRes, pendingRes, spentRes, profilesRes, meRes] = await Promise.all([
    loadSearchSummary(supabase, accountId, { isAdmin, userId }),
    listQ,
    scoped(),
    scoped().eq("best_email_status", "valid"),
    scoped().neq("stage", "nuevo"),
    scoped().not("next_followup_at", "is", null).lte("next_followup_at", endOfArgentinaDayIso()).not("stage", "in", "(cliente,descartado)"),
    scoped().in("enrich_status", ["pending", "running"]),
    isAdmin
      ? supabase.from("prospect_treg_calls").select("cost_micro").eq("account_id", accountId).gte("created_at", startOfArgentinaDayIso())
      : Promise.resolve({ data: null, error: null }),
    isAdmin
      ? supabase.from("profiles").select("user_id, full_name").eq("account_id", accountId).order("full_name")
      : Promise.resolve({ data: null, error: null }),
    supabase.from("profiles").select("full_name").eq("user_id", userId).maybeSingle(),
  ]);

  // Sin la migración 057 aplicada la tabla no existe: aviso claro en vez de un 500.
  if (listRes.error) {
    const missing = listRes.error.code === "42P01" || /relation .*companies/i.test(listRes.error.message);
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 p-6">
        <h1 className="text-xl font-semibold">Empresas</h1>
        <p className="text-sm text-muted-foreground">
          {missing
            ? "El módulo todavía no está activado: falta aplicar la migración 057 en la base."
            : `No se pudo cargar la lista: ${listRes.error.message}`}
        </p>
      </div>
    );
  }

  const eligibleCount = await eligibleCountP;
  const [funnel, seqRes] = await Promise.all([
    loadOutreachFunnel(supabase, accountId, { isAdmin, userId }),
    supabase.from("email_sequences").select("id, name, sequence_steps(count)").eq("account_id", accountId),
  ]);
  const sequences: Record<string, { name: string; steps: number }> = {};
  for (const s of (seqRes.data ?? []) as { id: string; name: string; sequence_steps: { count: number }[] }[]) {
    sequences[s.id] = { name: s.name, steps: s.sequence_steps?.[0]?.count ?? 0 };
  }
  const rows = (listRes.data ?? []) as CompanyRow[];
  const total = listRes.count ?? 0;
  const pages = Math.max(1, Math.ceil(total / PER_PAGE));
  const spentUsd = microToUsd(
    ((spentRes.data ?? []) as { cost_micro: number }[]).reduce((a, r) => a + (Number(r.cost_micro) || 0), 0),
  );
  const cap = dailyCapUsd();

  const profiles = (profilesRes.data ?? []) as { user_id: string; full_name: string | null }[];
  const names: Record<string, string> = Object.fromEntries(
    profiles.map((p) => [p.user_id, p.full_name || p.user_id.slice(0, 8)]),
  );
  const sellerName = (meRes.data?.full_name as string | null) ?? "";
  if (sellerName) names[userId] = sellerName;
  const asesores = profiles.map((p) => ({ id: p.user_id, name: names[p.user_id] }));

  function pageHref(n: number): string {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (typeof v === "string" && k !== "pagina") sp.set(k, v);
    }
    if (n > 1) sp.set("pagina", String(n));
    const qs = sp.toString();
    return qs ? `/empresas?${qs}` : "/empresas";
  }

  const exportHref = (() => {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (typeof v === "string" && k !== "pagina") sp.set(k, v);
    const qs = sp.toString();
    return qs ? `/api/prospecting/export?${qs}` : "/api/prospecting/export";
  })();

  const kpis = [
    { label: "Empresas", value: totalRes.count ?? 0 },
    { label: "Con correo verificado", value: validRes.count ?? 0 },
    { label: "Trabajadas", value: contactedRes.count ?? 0 },
    { label: "Para seguir hoy", value: dueRes.count ?? 0 },
  ];

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 pb-16 xl:max-w-7xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-foreground">Empresas</h1>
          <p className="text-sm text-muted-foreground">Prospección de empresas para planes corporativos.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && (
            <a
              href={exportHref}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-medium text-foreground hover:bg-muted sm:min-h-9"
            >
              <Download className="size-4" />
              CSV
            </a>
          )}
          <BulkEnrollDialog eligible={eligibleCount} />
          <SearchDialog />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {kpis.map((k) => (
          <div key={k.label} className="rounded-xl border border-border bg-card p-3">
            <p className="text-xs text-muted-foreground">{k.label}</p>
            <p className="text-2xl font-semibold tabular-nums text-foreground">{k.value}</p>
          </div>
        ))}
      </div>

      {(isAdmin || (pendingRes.count ?? 0) > 0) && (
        <p className="text-xs text-muted-foreground">
          {(pendingRes.count ?? 0) > 0 && `${pendingRes.count} empresas esperando que se completen sus datos y correos. `}
          {isAdmin && `Gasto de hoy en treg: US$ ${spentUsd.toFixed(3)} de US$ ${cap.toFixed(2)}.`}
        </p>
      )}

      {isAdmin && <OutreachStatus accountId={accountId} />}

      {funnel && <OutreachFunnelView funnel={funnel} />}

      {summary && <SearchSummary recent={summary.recent} rubros={summary.rubros} showCost={isAdmin} />}

      <CompanyFilters asesores={isAdmin ? asesores : []} sequences={Object.entries(sequences).map(([id, s]) => ({ id, name: s.name }))} />

      {rows.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border p-10 text-center">
          <Building2 className="size-8 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">
            {hasActiveCompanyFilters(filter) && (totalRes.count ?? 0) > 0
              ? "Ninguna empresa coincide con los filtros."
              : "Todavía no hay empresas. Usá “Buscar empresas” para traer las primeras."}
          </p>
        </div>
      ) : (
        <CompanyList
          rows={rows}
          sellerName={sellerName}
          isAdmin={isAdmin}
          asesores={asesores}
          names={names}
          initialOpenId={typeof params.empresa === "string" ? params.empresa : null}
          sequences={sequences}
        />
      )}

      {pages > 1 && (
        <nav className="flex items-center justify-between text-sm">
          {pageNum > 1 ? (
            <a href={pageHref(pageNum - 1)} className="min-h-11 px-2 py-2 text-primary underline sm:min-h-0">← Anterior</a>
          ) : <span />}
          <span className="text-muted-foreground">Página {pageNum} de {pages} · {total} empresas</span>
          {pageNum < pages ? (
            <a href={pageHref(pageNum + 1)} className="min-h-11 px-2 py-2 text-primary underline sm:min-h-0">Siguiente →</a>
          ) : <span />}
        </nav>
      )}
    </div>
  );
}
