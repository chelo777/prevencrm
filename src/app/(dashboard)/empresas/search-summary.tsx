import { ChevronDown } from "lucide-react";
import { pct, type RubroStats, type SearchRow } from "@/lib/prospecting/search-summary";

// Panel plegable: últimas búsquedas + qué tan bien rinde cada rubro.
// Server component (sin estado): <details> nativo para no sumar JS.

const TZ = "America/Argentina/Buenos_Aires";
const dayFmt = new Intl.DateTimeFormat("es-AR", { timeZone: TZ, day: "2-digit", month: "2-digit" });
const timeFmt = new Intl.DateTimeFormat("es-AR", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });

function when(iso: string): string {
  const d = new Date(iso);
  const today = dayFmt.format(new Date());
  const day = dayFmt.format(d);
  return day === today ? `hoy ${timeFmt.format(d)}` : `${day} ${timeFmt.format(d)}`;
}

function usd(micro: number): string {
  return `US$ ${(micro / 1_000_000).toFixed(micro < 10_000 ? 4 : 2).replace(".", ",")}`;
}

function Pct({ n, d, label }: { n: number; d: number; label: string }) {
  const p = pct(n, d);
  return (
    <div>
      <p className="text-lg font-semibold tabular-nums text-foreground">{p === null ? "—" : `${p} %`}</p>
      <p className="text-xs text-muted-foreground">
        {label}
        {p !== null && <span className="tabular-nums"> ({n})</span>}
      </p>
    </div>
  );
}

export function SearchSummary({
  recent,
  rubros,
  showCost,
}: {
  recent: SearchRow[];
  rubros: RubroStats[];
  showCost: boolean;
}) {
  if (recent.length === 0) return null;
  return (
    <details className="group rounded-xl border border-border bg-card">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-4 py-2 text-sm font-medium text-foreground [&::-webkit-details-marker]:hidden">
        Búsquedas y resultados por rubro
        <ChevronDown className="size-4 text-muted-foreground transition-transform group-open:rotate-180" />
      </summary>

      <div className="flex flex-col gap-5 border-t border-border px-4 py-4">
        <section className="flex flex-col gap-3">
          <h2 className="text-sm font-semibold text-foreground">Por rubro</h2>
          <p className="text-xs text-muted-foreground">
            Porcentajes sobre las empresas con datos ya completados. Las que todavía se están buscando no cuentan.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {rubros.map((r) => (
              <div key={r.key} className="flex flex-col gap-3 rounded-lg border border-border p-3">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="font-medium text-foreground first-letter:uppercase">{r.label}</p>
                  <p className="text-xs tabular-nums text-muted-foreground">
                    {r.companies} empresas · {r.searches} {r.searches === 1 ? "búsqueda" : "búsquedas"}
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <Pct n={r.withEmail} d={r.processed} label="con correo" />
                  <Pct n={r.validEmail} d={r.processed} label="verificado" />
                  <Pct n={r.withEmployees} d={r.processed} label="con empleados" />
                  <Pct n={r.employees10} d={r.processed} label="10+ empleados" />
                </div>
                <p className="text-xs tabular-nums text-muted-foreground">
                  {r.processed < r.companies
                    ? `Completadas ${r.processed} de ${r.companies}.`
                    : `Todas completadas.`}
                  {showCost && ` Búsquedas: ${usd(r.costMicro)}.`}
                </p>
              </div>
            ))}
          </div>
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold text-foreground">Últimas búsquedas</h2>
          <ul className="flex flex-col divide-y divide-border">
            {recent.map((s) => (
              <li key={s.id} className="flex flex-col gap-0.5 py-2 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                <p className="text-sm text-foreground">
                  <span className="tabular-nums text-muted-foreground">{when(s.created_at)}</span>
                  {" · "}
                  <span className="first-letter:uppercase">{s.rubro}</span>
                  <span className="text-muted-foreground"> en {s.zona}</span>
                </p>
                <p className="text-xs tabular-nums text-muted-foreground">
                  {s.found} encontradas · {s.inserted} nuevas · {s.duplicates} repetidas
                  {showCost && ` · ${usd(s.cost_micro)}`}
                </p>
              </li>
            ))}
          </ul>
          {recent.some((s) => s.found > 0 && s.duplicates / s.found >= 0.5) && (
            <p className="text-xs text-muted-foreground">
              Si una búsqueda trae más de la mitad repetidas, probá con una zona más chica (un barrio en vez de la
              ciudad) para traer empresas nuevas.
            </p>
          )}
        </section>
      </div>
    </details>
  );
}
