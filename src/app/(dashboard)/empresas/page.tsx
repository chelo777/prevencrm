import Link from "next/link";
import { Download } from "lucide-react";
import { getCurrentAccount } from "@/lib/auth/account";
import { hasMinRole } from "@/lib/auth/roles";
import {
  applyCompanyFilter,
  COMPANY_SORTS,
  hasActiveCompanyFilters,
  parseCompanyFilter,
  parseCompanySort,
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
import { OutreachAlert } from "./outreach-alert";
import { btnCls } from "./ui";

export const dynamic = "force-dynamic";

// Bandeja de empresas para planes corporativos (prospección con treg).
// Server component: aplica el filtro de la URL (el mismo módulo que usa el
// export CSV) acotado por rol, pagina en el servidor y trae columnas mínimas
// (egress de Supabase Free). La ficha y las acciones son cliente.

const PER_PAGE = 25;
const LIST_COLUMNS =
  "id, name, category, city, phone_e164, best_email, best_email_status, employees_est, priority, stage, assigned_agent_id, next_followup_at, enrich_status, outreach_status, outreach_sequence_id, outreach_sent, outreach_next_at";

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
  const sort = COMPANY_SORTS[parseCompanySort(params.orden)];
  const listQ = listBase
    .order(sort.column, { ascending: sort.ascending, nullsFirst: false })
    .order("created_at", { ascending: false })
    .order("id")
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

  const [summary, listRes, totalRes, readyRes, repliedRes, dueRes, pendingRes, spentRes, profilesRes, meRes] = await Promise.all([
    loadSearchSummary(supabase, accountId, { isAdmin, userId }),
    listQ,
    scoped(),
    scoped().eq("best_email_status", "valid").eq("stage", "nuevo").is("outreach_status", null),
    scoped().eq("stage", "respondio"),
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
  const seqRes = await supabase
    .from("email_sequences")
    .select("id, name, sequence_steps(count)")
    .eq("account_id", accountId)
    .eq("sequence_steps.kind", "email");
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
      if (typeof v === "string" && k !== "pagina" && k !== "empresa") sp.set(k, v);
    }
    if (n > 1) sp.set("pagina", String(n));
    const qs = sp.toString();
    return qs ? `/empresas?${qs}` : "/empresas";
  }

  const exportHref = (() => {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (typeof v === "string" && k !== "pagina" && k !== "empresa") sp.set(k, v);
    const qs = sp.toString();
    return qs ? `/api/prospecting/export?${qs}` : "/api/prospecting/export";
  })();

  // Cada número es una lista de trabajo: al tocarlo se filtra.
  const kpis = [
    { label: "Para seguir hoy", value: dueRes.count ?? 0, href: "/empresas?seguir=hoy&orden=seguimiento" },
    { label: "Listas para escribir", value: readyRes.count ?? 0, href: "/empresas?etapa=nuevo&correo=1&secuencia=ninguna" },
    { label: "Respondieron", value: repliedRes.count ?? 0, href: "/empresas?etapa=respondio" },
    { label: "Todas", value: totalRes.count ?? 0, href: "/empresas" },
  ];

  return (
    <div className="flex flex-col gap-4 pb-24">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold text-foreground">Empresas</h1>
        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && (
            <a href={exportHref} className={btnCls}>
              <Download className="size-4" /> CSV
            </a>
          )}
          <BulkEnrollDialog eligible={eligibleCount} />
          <SearchDialog />
        </div>
      </div>

      {isAdmin && <OutreachAlert />}

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
        {kpis.map((k) => (
          <Link key={k.label} href={k.href} className="rounded-xl border border-border bg-card p-3 hover:border-primary/50 hover:bg-muted/40">
            <p className="text-xs text-muted-foreground">{k.label}</p>
            <p className="text-2xl font-semibold text-foreground tabular-nums">{k.value}</p>
          </Link>
        ))}
      </div>

      <CompanyFilters asesores={isAdmin ? asesores : []} sequences={Object.entries(sequences).map(([id, s]) => ({ id, name: s.name }))} />

      <CompanyList
        rows={rows}
        sellerName={sellerName}
        isAdmin={isAdmin}
        asesores={asesores}
        names={names}
        sequences={sequences}
        emptyText={
          hasActiveCompanyFilters(filter) && (totalRes.count ?? 0) > 0
            ? "Ninguna empresa coincide con los filtros."
            : "Todavía no hay empresas. Usá “Buscar empresas” para traer las primeras."
        }
      />

      {total > 0 && (
        <nav aria-label="Páginas" className="flex items-center justify-between gap-2 text-sm">
          {pageNum > 1 ? <Link href={pageHref(pageNum - 1)} className={btnCls}>Anterior</Link> : <span />}
          <span className="text-center text-xs text-muted-foreground tabular-nums sm:text-sm">
            {from + 1}–{from + rows.length} de {total}
          </span>
          {pageNum < pages ? <Link href={pageHref(pageNum + 1)} className={btnCls}>Siguiente</Link> : <span />}
        </nav>
      )}

      {summary && <SearchSummary recent={summary.recent} rubros={summary.rubros} showCost={isAdmin} />}

      {(isAdmin || (pendingRes.count ?? 0) > 0) && (
        <p className="text-xs text-muted-foreground">
          {(pendingRes.count ?? 0) > 0 && `${pendingRes.count} empresas esperando que se completen sus datos y correos. `}
          {isAdmin && `Gasto de hoy en búsquedas: US$ ${spentUsd.toFixed(3)} de US$ ${cap.toFixed(2)}.`}
        </p>
      )}
    </div>
  );
}
