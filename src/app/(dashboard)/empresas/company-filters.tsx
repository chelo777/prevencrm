"use client";

import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { SlidersHorizontal, X } from "lucide-react";
import { COMPANY_STAGES, STAGE_LABELS } from "@/lib/prospecting/stages";
import { OUTREACH_FILTERS } from "@/lib/prospecting/company-filter";

// Filtros de /empresas en la URL (mismo patrón que la bandeja de leads):
// la página los aplica server-side y el export CSV usa los mismos.
// En el celular van detrás de un botón con contador.

interface Option {
  id: string;
  name: string;
}

const KEYS = ["etapa", "q", "rubro", "ciudad", "emp", "correo", "wa", "asesor", "seguir", "secuencia", "seq"] as const;
type Key = (typeof KEYS)[number];

export function CompanyFilters({ asesores = [], sequences = [] }: { asesores?: Option[]; sequences?: Option[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [open, setOpen] = useState(false);
  const get = (k: Key) => searchParams.get(k) ?? "";
  const [text, setText] = useState({ q: get("q"), rubro: get("rubro"), ciudad: get("ciudad") });

  const activeCount = KEYS.filter((k) => get(k)).length;

  function push(mutate: (p: URLSearchParams) => void) {
    const params = new URLSearchParams(searchParams.toString());
    mutate(params);
    params.delete("pagina");
    const qs = params.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname);
  }
  function apply(key: Key, value: string) {
    push((p) => (value ? p.set(key, value) : p.delete(key)));
  }
  function applyText(e: React.FormEvent) {
    e.preventDefault();
    push((p) => {
      for (const k of ["q", "rubro", "ciudad"] as const) {
        const v = text[k].trim();
        if (v) p.set(k, v);
        else p.delete(k);
      }
    });
    setOpen(false);
  }
  function clearAll() {
    setText({ q: "", rubro: "", ciudad: "" });
    push((p) => KEYS.forEach((k) => p.delete(k)));
    setOpen(false);
  }

  const field =
    "min-h-11 w-full rounded-lg border border-border bg-card px-3 text-sm text-foreground sm:min-h-0 sm:w-auto sm:py-2";

  const controls = (
    <>
      <form onSubmit={applyText} className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
        <input aria-label="Buscar por nombre" placeholder="Nombre" value={text.q} onChange={(e) => setText({ ...text, q: e.target.value })} className={field} />
        <input aria-label="Rubro" placeholder="Rubro" value={text.rubro} onChange={(e) => setText({ ...text, rubro: e.target.value })} className={field} />
        <input aria-label="Ciudad" placeholder="Ciudad" value={text.ciudad} onChange={(e) => setText({ ...text, ciudad: e.target.value })} className={field} />
        <button type="submit" className="min-h-11 rounded-lg border border-border bg-card px-3 text-sm font-medium hover:bg-muted sm:min-h-0 sm:py-2">
          Aplicar
        </button>
      </form>
      <select aria-label="Etapa" value={get("etapa")} onChange={(e) => apply("etapa", e.target.value)} className={field}>
        <option value="">Todas las etapas</option>
        {COMPANY_STAGES.map((s) => (
          <option key={s} value={s}>{STAGE_LABELS[s]}</option>
        ))}
      </select>
      <select aria-label="Empleados" value={get("emp")} onChange={(e) => apply("emp", e.target.value)} className={field}>
        <option value="">Cualquier tamaño</option>
        <option value="10">10+ empleados</option>
        <option value="50">50+ empleados</option>
      </select>
      <select aria-label="Estado de la secuencia" value={get("secuencia")} onChange={(e) => apply("secuencia", e.target.value)} className={field}>
        <option value="">Cualquier secuencia</option>
        {Object.entries(OUTREACH_FILTERS).map(([k, v]) => (
          <option key={k} value={k}>{v.label}</option>
        ))}
      </select>
      {sequences.length > 1 && (
        <select aria-label="Secuencia" value={get("seq")} onChange={(e) => apply("seq", e.target.value)} className={field}>
          <option value="">Todas las secuencias</option>
          {sequences.map((s) => (
            <option key={s.id} value={s.id}>{s.name}</option>
          ))}
        </select>
      )}
      <select aria-label="Seguimiento" value={get("seguir")} onChange={(e) => apply("seguir", e.target.value)} className={field}>
        <option value="">Cualquier seguimiento</option>
        <option value="hoy">Para seguir hoy</option>
      </select>
      {asesores.length > 0 && (
        <select aria-label="Asesor" value={get("asesor")} onChange={(e) => apply("asesor", e.target.value)} className={field}>
          <option value="">Todos los asesores</option>
          <option value="none">Sin asignar</option>
          {asesores.map((a) => (
            <option key={a.id} value={a.id}>{a.name}</option>
          ))}
        </select>
      )}
      <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-0">
        <input type="checkbox" checked={get("correo") === "1"} onChange={(e) => apply("correo", e.target.checked ? "1" : "")} className="size-4" />
        Con correo verificado
      </label>
      <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-0">
        <input type="checkbox" checked={get("wa") === "1"} onChange={(e) => apply("wa", e.target.checked ? "1" : "")} className="size-4" />
        WhatsApp público
      </label>
    </>
  );

  return (
    <>
      <div className="flex items-center gap-2 sm:hidden">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-medium text-foreground"
        >
          <SlidersHorizontal className="size-4" />
          Filtros
          {activeCount > 0 && (
            <span className="inline-flex size-5 items-center justify-center rounded-full bg-primary text-xs font-semibold tabular-nums text-primary-foreground">
              {activeCount}
            </span>
          )}
        </button>
        {activeCount > 0 && (
          <button type="button" onClick={clearAll} className="min-h-11 px-2 text-sm text-muted-foreground underline">
            Limpiar
          </button>
        )}
      </div>

      {open && (
        <div className="fixed inset-0 z-50 flex flex-col bg-background p-4 sm:hidden">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-base font-semibold">Filtros</h2>
            <button type="button" aria-label="Cerrar" onClick={() => setOpen(false)} className="inline-flex size-11 items-center justify-center">
              <X className="size-5" />
            </button>
          </div>
          <div className="flex flex-col gap-3 overflow-y-auto">{controls}</div>
        </div>
      )}

      <div className="hidden flex-wrap items-center gap-2 sm:flex">
        {controls}
        {activeCount > 0 && (
          <button type="button" onClick={clearAll} className="px-2 text-sm text-muted-foreground underline">
            Limpiar
          </button>
        )}
      </div>
    </>
  );
}
