"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Building2, Loader2, Mail, Phone, Send, X } from "lucide-react";
import { toast } from "sonner";
import { STAGE_LABELS, type CompanyStage } from "@/lib/prospecting/stages";
import { cn } from "@/lib/utils";
import { EnrollDialog } from "./bulk-enroll-dialog";
import { CompanyDetailDialog } from "./company-detail-dialog";
import { OutreachBadge, type SequenceInfo } from "./outreach-badge";
import { btnCls, fieldCls } from "./ui";

export interface CompanyRow {
  id: string;
  name: string;
  category: string | null;
  city: string | null;
  phone_e164: string | null;
  best_email: string | null;
  best_email_status: string;
  employees_est: number | null;
  priority: number;
  stage: CompanyStage;
  assigned_agent_id: string | null;
  next_followup_at: string | null;
  enrich_status: string;
  outreach_status: string | null;
  outreach_sequence_id: string | null;
  outreach_sent: number;
  outreach_next_at: string | null;
}

const STAGE_CLASS: Record<CompanyStage, string> = {
  nuevo: "bg-muted text-muted-foreground",
  contactado: "bg-blue-500/15 text-blue-700 dark:text-blue-300",
  respondio: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  reunion: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  cliente: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  descartado: "bg-red-500/10 text-red-700 dark:text-red-300",
};

function Stage({ stage }: { stage: CompanyStage }) {
  return <span className={`rounded-full px-2 py-0.5 text-xs whitespace-nowrap ${STAGE_CLASS[stage]}`}>{STAGE_LABELS[stage]}</span>;
}

function Priority({ value }: { value: number }) {
  const cls = value >= 60 ? "text-emerald-700 dark:text-emerald-400" : value >= 35 ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground";
  return <span className={`font-semibold tabular-nums ${cls}`} title="Prioridad de 0 a 100">{value}</span>;
}

const day = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
function Followup({ iso }: { iso: string | null }) {
  if (!iso) return <span className="text-muted-foreground">—</span>;
  const due = day(new Date(iso));
  const today = day(new Date());
  const [, m, d] = due.split("-");
  if (due < today) return <span className="font-medium text-red-700 dark:text-red-400">Vencido {d}/{m}</span>;
  if (due === today) return <span className="font-medium text-amber-700 dark:text-amber-400">Hoy</span>;
  return <span className="text-muted-foreground">{d}/{m}</span>;
}

function Contact({ row }: { row: CompanyRow }) {
  const ok = row.best_email && row.best_email_status !== "invalid";
  const verified = ok && row.best_email_status === "valid";
  const label = verified
    ? "Correo verificado"
    : ok
      ? "Correo sin verificar"
      : row.enrich_status === "pending" || row.enrich_status === "running"
        ? "Buscando correo…"
        : "Sin correo";
  return (
    <span className="inline-flex items-center gap-2 text-xs whitespace-nowrap">
      <span className={cn("inline-flex items-center gap-1", verified ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground")}>
        <Mail className="size-3.5" /> {label}
      </span>
      {row.phone_e164 && <Phone className="size-3.5 text-muted-foreground" aria-label="Con teléfono" />}
    </span>
  );
}

export function CompanyList({
  rows,
  sellerName,
  isAdmin,
  asesores,
  names,
  emptyText,
  sequences = {},
}: {
  rows: CompanyRow[];
  sellerName: string;
  isAdmin: boolean;
  asesores: { id: string; name: string }[];
  names: Record<string, string>;
  emptyText: string;
  sequences?: Record<string, SequenceInfo>;
}) {
  const params = useSearchParams();
  // ?empresa=<id> (avisos) abre la ficha aunque no esté en esta página.
  const requested = params.get("empresa");
  const [openId, setOpenId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (!requested) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOpenId(requested);
    // Se saca de la dirección: recargar o volver no debe reabrir la ficha.
    const url = new URL(window.location.href);
    url.searchParams.delete("empresa");
    window.history.replaceState(null, "", url.pathname + url.search);
  }, [requested]);

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  const allOn = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const togglePage = () =>
    setSelected((s) => {
      const n = new Set(s);
      for (const r of rows) if (allOn) n.delete(r.id); else n.add(r.id);
      return n;
    });

  const th = "px-3 py-2.5 font-medium whitespace-nowrap";

  return (
    <>
      {rows.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border p-10 text-center">
          <Building2 className="size-8 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">{emptyText}</p>
        </div>
      ) : (
        <>
          {/* Celular y tablet: tarjetas */}
          <ul className="-mx-4 flex flex-col divide-y divide-border border-y border-border sm:mx-0 sm:rounded-xl sm:border lg:hidden">
            {rows.map((r) => (
              <li key={r.id} className={cn("flex items-start", selected.has(r.id) && "bg-primary/5")}>
                <label className="flex min-h-11 shrink-0 items-start py-4 pr-1 pl-4">
                  <input type="checkbox" checked={selected.has(r.id)} onChange={() => toggle(r.id)} className="size-5" aria-label={`Seleccionar ${r.name}`} />
                </label>
                <button type="button" onClick={() => setOpenId(r.id)} className="flex min-w-0 flex-1 flex-col gap-1.5 py-3 pr-4 pl-2 text-left">
                  <span className="flex w-full items-start justify-between gap-2">
                    <span className="min-w-0 font-medium break-words text-foreground">{r.name}</span>
                    <Priority value={r.priority} />
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {[r.category, r.city, r.employees_est != null ? `${r.employees_est} empleados` : null].filter(Boolean).join(" · ")}
                  </span>
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                    <Stage stage={r.stage} />
                    <Contact row={r} />
                    <OutreachBadge row={r} sequences={sequences} compact />
                    {r.next_followup_at && <span className="text-xs">Seguimiento: <Followup iso={r.next_followup_at} /></span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>

          {/* Escritorio: tabla */}
          <div className="hidden overflow-x-auto rounded-xl border border-border lg:block">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="w-10 py-2.5 pl-3">
                    <input type="checkbox" checked={allOn} onChange={togglePage} className="size-4 align-middle" aria-label="Seleccionar toda la página" />
                  </th>
                  <th className={th}>Empresa</th>
                  <th className={th}>Contacto</th>
                  <th className={cn(th, "text-right")}>Empleados</th>
                  <th className={th}>Etapa</th>
                  <th className={th}>Secuencia</th>
                  <th className={th}>Seguimiento</th>
                  {isAdmin && <th className={th}>Asesor</th>}
                  <th className={cn(th, "text-right")}>Prioridad</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((r) => (
                  <tr key={r.id} onClick={() => setOpenId(r.id)} className={cn("cursor-pointer hover:bg-muted/40", selected.has(r.id) && "bg-primary/5")}>
                    <td className="py-2.5 pl-3" onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" checked={selected.has(r.id)} onChange={() => toggle(r.id)} className="size-4 align-middle" aria-label={`Seleccionar ${r.name}`} />
                    </td>
                    <td className="max-w-72 px-3 py-2.5">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpenId(r.id);
                        }}
                        className="block max-w-full truncate text-left font-medium text-foreground hover:underline"
                      >
                        {r.name}
                      </button>
                      <span className="block truncate text-xs text-muted-foreground">{[r.category, r.city].filter(Boolean).join(" · ") || "—"}</span>
                    </td>
                    <td className="px-3 py-2.5"><Contact row={r} /></td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{r.employees_est ?? <span className="text-muted-foreground">—</span>}</td>
                    <td className="px-3 py-2.5"><Stage stage={r.stage} /></td>
                    <td className="px-3 py-2.5"><OutreachBadge row={r} sequences={sequences} /></td>
                    <td className="px-3 py-2.5 text-xs whitespace-nowrap"><Followup iso={r.next_followup_at} /></td>
                    {isAdmin && (
                      <td className="max-w-32 truncate px-3 py-2.5 text-xs text-muted-foreground">
                        {r.assigned_agent_id ? (names[r.assigned_agent_id] ?? "—") : "Sin asignar"}
                      </td>
                    )}
                    <td className="px-3 py-2.5 text-right"><Priority value={r.priority} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {selected.size > 0 && (
        <SelectionBar ids={[...selected]} clear={() => setSelected(new Set())} asesores={isAdmin ? asesores : []} />
      )}

      <CompanyDetailDialog
        companyId={openId}
        onClose={() => setOpenId(null)}
        onNavigate={setOpenId}
        siblings={rows.map((r) => r.id)}
        sellerName={sellerName}
        isAdmin={isAdmin}
        asesores={asesores}
        names={names}
      />
    </>
  );
}

function SelectionBar({ ids, clear, asesores }: { ids: string[]; clear: () => void; asesores: { id: string; name: string }[] }) {
  const router = useRouter();
  const [enroll, setEnroll] = useState(false);
  const [busy, setBusy] = useState(false);

  async function assign(value: string) {
    if (!value) return;
    setBusy(true);
    try {
      const res = await fetch("/api/prospecting/companies/assign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyIds: ids, agentId: value === "none" ? null : value }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error ?? "No se pudo asignar");
        return;
      }
      toast.success(`${d.affected} ${d.affected === 1 ? "empresa actualizada" : "empresas actualizadas"}`);
      clear();
      router.refresh();
    } catch {
      toast.error("No hay conexión. Probá de nuevo.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card pb-[env(safe-area-inset-bottom)] shadow-lg">
        <div className="mx-auto flex min-h-14 max-w-3xl flex-wrap items-center gap-2 px-4 py-2">
          <span className="text-sm font-medium tabular-nums">{ids.length} {ids.length === 1 ? "seleccionada" : "seleccionadas"}</span>
          <span className="ml-auto flex items-center gap-2">
            {busy && <Loader2 className="size-4 animate-spin" />}
            {asesores.length > 0 && (
              <select aria-label="Asignar a un asesor" value="" disabled={busy} onChange={(e) => void assign(e.target.value)} className={cn(fieldCls, "w-28 sm:w-40")}>
                <option value="">Asignar a…</option>
                <option value="none">Sin asignar</option>
                {asesores.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            )}
            <button type="button" onClick={() => setEnroll(true)} className={btnCls}>
              <Send className="size-4" /> Secuencia
            </button>
            <button type="button" onClick={clear} aria-label="Cancelar selección" className="inline-flex size-11 items-center justify-center text-muted-foreground hover:text-foreground sm:size-9">
              <X className="size-5" />
            </button>
          </span>
        </div>
      </div>
      <EnrollDialog open={enroll} onOpenChange={setEnroll} eligible={ids.length} companyIds={ids} onDone={clear} />
    </>
  );
}
