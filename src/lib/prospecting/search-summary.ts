import type { SupabaseClient } from "@supabase/supabase-js";

// Panel "Búsquedas y resultados por rubro" de /empresas.
//
// Agrupa las búsquedas por rubro (sin importar mayúsculas ni acentos:
// "Estudios contables" y "estudios contables" son el mismo) y mide, sobre las
// empresas que entraron por esas búsquedas, cuántas trajeron correo y cantidad
// de empleados. Los porcentajes son sobre las YA procesadas por el cron: las
// pendientes todavía no tienen datos y bajarían el número sin motivo.
//
// Egress (Supabase Free): solo conteos `head: true`, nunca filas de empresas.

export interface SearchRow {
  id: string;
  rubro: string;
  zona: string;
  found: number;
  inserted: number;
  duplicates: number;
  cost_micro: number;
  created_at: string;
}

export interface RubroGroup {
  key: string;
  label: string;
  searchIds: string[];
  searches: number;
  found: number;
  inserted: number;
  costMicro: number;
  lastAt: string;
}

export interface RubroStats extends RubroGroup {
  companies: number;
  processed: number;
  withEmail: number;
  validEmail: number;
  withEmployees: number;
  employees10: number;
}

export const SEARCH_COLUMNS = "id, rubro, zona, found, inserted, duplicates, cost_micro, created_at";
/** Búsquedas que se leen para armar los grupos (las últimas). */
export const SEARCH_HISTORY_LIMIT = 200;
/** Búsquedas que se listan en el panel. */
export const RECENT_SEARCHES = 10;
/** Rubros que se miden (los de búsqueda más reciente): 6 conteos por rubro. */
export const MAX_RUBROS = 8;

export function normalizeRubro(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Agrupa por rubro normalizado. Entrada y salida ordenadas de más nueva a más vieja. */
export function groupByRubro(searches: SearchRow[]): RubroGroup[] {
  const groups = new Map<string, RubroGroup>();
  const sorted = [...searches].sort((a, b) => b.created_at.localeCompare(a.created_at));
  for (const s of sorted) {
    const key = normalizeRubro(s.rubro);
    if (!key) continue;
    let g = groups.get(key);
    if (!g) {
      // La etiqueta es como se escribió en la búsqueda más reciente.
      g = { key, label: s.rubro.trim(), searchIds: [], searches: 0, found: 0, inserted: 0, costMicro: 0, lastAt: s.created_at };
      groups.set(key, g);
    }
    g.searchIds.push(s.id);
    g.searches += 1;
    g.found += Number(s.found) || 0;
    g.inserted += Number(s.inserted) || 0;
    g.costMicro += Number(s.cost_micro) || 0;
  }
  return [...groups.values()];
}

/** Porcentaje entero, o null si no hay base (se muestra "—", no "0 %"). */
export function pct(n: number, d: number): number | null {
  return d > 0 ? Math.round((100 * n) / d) : null;
}

export async function loadSearchSummary(
  supabase: SupabaseClient,
  accountId: string,
  scope: { isAdmin: boolean; userId: string },
): Promise<{ recent: SearchRow[]; rubros: RubroStats[] } | null> {
  // La RLS de prospect_searches ya acota al asesor a sus propias búsquedas.
  const { data, error } = await supabase
    .from("prospect_searches")
    .select(SEARCH_COLUMNS)
    .eq("account_id", accountId)
    .order("created_at", { ascending: false })
    .limit(SEARCH_HISTORY_LIMIT);
  if (error) {
    console.error("[prospecting] search summary:", error);
    return null;
  }
  const searches = (data ?? []) as SearchRow[];
  const groups = groupByRubro(searches).slice(0, MAX_RUBROS);

  const rubros = await Promise.all(
    groups.map(async (g) => {
      const count = () => {
        let q = supabase
          .from("companies")
          .select("id", { count: "exact", head: true })
          .eq("account_id", accountId)
          .in("search_id", g.searchIds);
        if (!scope.isAdmin) q = q.eq("assigned_agent_id", scope.userId);
        return q;
      };
      const [all, processed, withEmail, valid, withEmp, emp10] = await Promise.all([
        count(),
        count().in("enrich_status", ["done", "failed"]),
        count().in("best_email_status", ["valid", "risky"]),
        count().eq("best_email_status", "valid"),
        count().in("enrich_status", ["done", "failed"]).not("employees_est", "is", null),
        count().gte("employees_est", 10),
      ]);
      return {
        ...g,
        companies: all.count ?? 0,
        processed: processed.count ?? 0,
        withEmail: withEmail.count ?? 0,
        validEmail: valid.count ?? 0,
        withEmployees: withEmp.count ?? 0,
        employees10: emp10.count ?? 0,
      } satisfies RubroStats;
    }),
  );

  return { recent: searches.slice(0, RECENT_SEARCHES), rubros };
}
