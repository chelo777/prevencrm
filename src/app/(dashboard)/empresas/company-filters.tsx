"use client";

import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Search, SlidersHorizontal, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { COMPANY_SORTS, OUTREACH_FILTERS, parseCompanySort, type OutreachFilterKey } from "@/lib/prospecting/company-filter";
import { COMPANY_STAGES, isCompanyStage, STAGE_LABELS } from "@/lib/prospecting/stages";
import { cn } from "@/lib/utils";
import { btnCls, fieldCls, labelCls, primaryCls } from "./ui";

// Filtros de /empresas en la URL (mismo patrón que la bandeja de leads): la
// página los aplica en el servidor y el export CSV usa los mismos. La
// búsqueda por nombre y el orden quedan a la vista; el resto, detrás de
// "Filtros" (panel en escritorio, hoja desde abajo en el celular).

interface Option {
  id: string;
  name: string;
}
const KEYS = ["etapa", "rubro", "ciudad", "emp", "correo", "wa", "asesor", "seguir", "secuencia", "seq"] as const;
type Key = (typeof KEYS)[number];

export function CompanyFilters({ asesores = [], sequences = [] }: { asesores?: Option[]; sequences?: Option[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [panel, setPanel] = useState<"popover" | "sheet" | null>(null);
  const get = (k: string) => params.get(k) ?? "";

  function push(changes: Record<string, string>) {
    const p = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(changes)) if (v) p.set(k, v); else p.delete(k);
    p.delete("pagina");
    const qs = p.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname);
  }

  const chipLabel = (k: Key, v: string): string => {
    switch (k) {
      case "etapa": return isCompanyStage(v) ? STAGE_LABELS[v] : v;
      case "rubro": return `Rubro: ${v}`;
      case "ciudad": return `Ciudad: ${v}`;
      case "emp": return `${v}+ empleados`;
      case "correo": return "Con correo verificado";
      case "wa": return "WhatsApp público";
      case "asesor": return v === "none" ? "Sin asignar" : (asesores.find((a) => a.id === v)?.name ?? "Asesor");
      case "seguir": return "Para seguir hoy";
      case "secuencia": return OUTREACH_FILTERS[v as OutreachFilterKey]?.label ?? v;
      case "seq": return sequences.find((s) => s.id === v)?.name ?? "Secuencia";
    }
  };
  const active = KEYS.filter((k) => get(k));

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    push(Object.fromEntries(KEYS.map((k) => [k, String(f.get(k) ?? "").trim()])));
    setPanel(null);
  }
  const clearAll = () => {
    push(Object.fromEntries(KEYS.map((k) => [k, ""])));
    setPanel(null);
  };

  const select = (name: Key, label: string, any: string, options: [string, string][]) => (
    <label className={labelCls}>
      {label}
      <select name={name} defaultValue={get(name)} className={fieldCls}>
        <option value="">{any}</option>
        {options.map(([v, l]) => (
          <option key={v} value={v}>{l}</option>
        ))}
      </select>
    </label>
  );
  const check = (name: Key, label: string) => (
    <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-8">
      <input type="checkbox" name={name} value="1" defaultChecked={get(name) === "1"} className="size-4" /> {label}
    </label>
  );

  // Se vuelve a montar al cambiar la URL para tomar los valores vigentes.
  const form = (
    <form key={params.toString()} onSubmit={submit} className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        {select("etapa", "Etapa", "Todas", COMPANY_STAGES.map((s) => [s, STAGE_LABELS[s]]))}
        {select("seguir", "Seguimiento", "Cualquiera", [["hoy", "Vencido o para hoy"]])}
        <label className={labelCls}>Rubro<input name="rubro" defaultValue={get("rubro")} maxLength={80} className={fieldCls} /></label>
        <label className={labelCls}>Ciudad<input name="ciudad" defaultValue={get("ciudad")} maxLength={80} className={fieldCls} /></label>
        {select("emp", "Tamaño", "Cualquiera", [["10", "10 o más empleados"], ["50", "50 o más empleados"]])}
        {select("secuencia", "Estado de la secuencia", "Cualquiera", Object.entries(OUTREACH_FILTERS).map(([k, v]) => [k, v.label]))}
        {sequences.length > 0 && select("seq", "Secuencia", "Todas", sequences.map((s) => [s.id, s.name]))}
        {asesores.length > 0 && select("asesor", "Asesor", "Todos", [["none", "Sin asignar"], ...asesores.map((a): [string, string] => [a.id, a.name])])}
      </div>
      <div className="flex flex-col sm:flex-row sm:gap-4">
        {check("correo", "Con correo verificado")}
        {check("wa", "WhatsApp público")}
      </div>
      <div className="flex gap-2">
        <button type="submit" className={cn(primaryCls, "flex-1")}>Aplicar</button>
        {active.length > 0 && <button type="button" onClick={clearAll} className={btnCls}>Limpiar</button>}
      </div>
    </form>
  );
  const label = (
    <>
      <SlidersHorizontal className="size-4" /> Filtros
      {active.length > 0 && (
        <span className="inline-flex size-5 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground tabular-nums">{active.length}</span>
      )}
    </>
  );

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <form
          role="search"
          key={get("q")}
          onSubmit={(e) => {
            e.preventDefault();
            push({ q: String(new FormData(e.currentTarget).get("q") ?? "").trim() });
          }}
          className="relative w-full sm:max-w-xs"
        >
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <input name="q" type="search" enterKeyHint="search" defaultValue={get("q")} placeholder="Buscar por nombre" aria-label="Buscar por nombre" maxLength={80} className={cn(fieldCls, "pl-9")} />
        </form>
        <Popover open={panel === "popover"} onOpenChange={(v) => setPanel(v ? "popover" : null)}>
          <PopoverTrigger className={cn(btnCls, "hidden sm:inline-flex")}>{label}</PopoverTrigger>
          <PopoverContent align="start" className="w-[30rem] p-4">{form}</PopoverContent>
        </Popover>
        <button type="button" onClick={() => setPanel("sheet")} className={cn(btnCls, "sm:hidden")}>{label}</button>
        <select aria-label="Ordenar" value={parseCompanySort(get("orden"))} onChange={(e) => push({ orden: e.target.value === "prioridad" ? "" : e.target.value })} className={cn(fieldCls, "min-w-0 flex-1 sm:ml-auto sm:w-auto sm:flex-none")}>
          {Object.entries(COMPANY_SORTS).map(([k, v]) => (
            <option key={k} value={k}>{v.label}</option>
          ))}
        </select>
      </div>

      {(active.length > 0 || get("q")) && (
        <div className="flex flex-wrap gap-1.5">
          {[...(get("q") ? [["q", `Nombre: ${get("q")}`]] : []), ...active.map((k) => [k, chipLabel(k, get(k))])].map(([k, l]) => (
            <button key={k} type="button" onClick={() => push({ [k]: "" })} aria-label={`Quitar filtro ${l}`} className="inline-flex min-h-9 items-center gap-1 rounded-full bg-primary/10 px-3 text-xs font-medium text-foreground hover:bg-primary/20 sm:min-h-7">
              {l} <X className="size-3.5" />
            </button>
          ))}
        </div>
      )}

      <Sheet open={panel === "sheet"} onOpenChange={(v) => setPanel(v ? "sheet" : null)}>
        <SheetContent side="bottom" className="max-h-[88dvh] overflow-y-auto rounded-t-2xl">
          <SheetHeader><SheetTitle>Filtros</SheetTitle></SheetHeader>
          <div className="px-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">{form}</div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
