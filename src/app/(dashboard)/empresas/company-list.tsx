"use client";

import { useState } from "react";
import { Mail, Phone } from "lucide-react";
import { STAGE_LABELS, type CompanyStage } from "@/lib/prospecting/stages";
import { CompanyDetailSheet } from "./company-detail";
import { OutreachBadge, type SequenceInfo } from "./outreach-badge";

export interface CompanyRow {
  id: string;
  name: string;
  category: string | null;
  city: string | null;
  phone_e164: string | null;
  best_email: string | null;
  best_email_status: string;
  employees_est: number | null;
  reviews: number;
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

function priorityClass(p: number) {
  if (p >= 60) return "text-emerald-600 dark:text-emerald-400";
  if (p >= 35) return "text-amber-600 dark:text-amber-400";
  return "text-muted-foreground";
}

function followupLabel(iso: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  const overdue = d.getTime() < Date.now();
  const txt = d.toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit" });
  return overdue ? `vencido ${txt}` : txt;
}

function EmailBadge({ row }: { row: CompanyRow }) {
  if (row.best_email && row.best_email_status !== "invalid") {
    return (
      <span className={`inline-flex items-center gap-1 text-xs ${row.best_email_status === "valid" ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"}`}>
        <Mail className="size-3.5" />
        {row.best_email_status === "valid" ? "verificado" : "sin verificar"}
      </span>
    );
  }
  return <span className="text-xs text-muted-foreground">{(row.enrich_status === "pending" || row.enrich_status === "running") ? "buscando…" : "sin correo"}</span>;
}

export function CompanyList({
  rows,
  sellerName,
  isAdmin,
  asesores,
  names,
  initialOpenId = null,
  sequences = {},
}: {
  rows: CompanyRow[];
  sellerName: string;
  isAdmin: boolean;
  asesores: { id: string; name: string }[];
  names: Record<string, string>;
  initialOpenId?: string | null;
  sequences?: Record<string, SequenceInfo>;
}) {
  // ?empresa=<id> (aviso de respuesta) abre la ficha aunque no esté en esta página.
  const [openId, setOpenId] = useState<string | null>(initialOpenId);

  return (
    <>
      {/* Mobile: tarjetas a ancho completo */}
      <ul className="-mx-4 flex flex-col divide-y divide-border sm:hidden">
        {rows.map((r) => (
          <li key={r.id}>
            <button type="button" onClick={() => setOpenId(r.id)} className="flex w-full flex-col gap-1 px-4 py-3 text-left">
              <span className="flex items-start justify-between gap-2">
                <span className="font-medium text-foreground">{r.name}</span>
                <span className={`shrink-0 text-sm font-semibold tabular-nums ${priorityClass(r.priority)}`}>{r.priority}</span>
              </span>
              <span className="text-xs text-muted-foreground">{[r.category, r.city].filter(Boolean).join(" · ")}</span>
              <span className="flex flex-wrap items-center gap-2">
                <span className={`rounded-full px-2 py-0.5 text-xs ${STAGE_CLASS[r.stage]}`}>{STAGE_LABELS[r.stage]}</span>
                <EmailBadge row={r} />
                {r.phone_e164 && <Phone className="size-3.5 text-muted-foreground" />}
                <OutreachBadge row={r} sequences={sequences} compact />
                {r.employees_est != null && <span className="text-xs text-muted-foreground">~{r.employees_est} emp.</span>}
                {r.next_followup_at && <span className="text-xs text-muted-foreground">seguir {followupLabel(r.next_followup_at)}</span>}
              </span>
            </button>
          </li>
        ))}
      </ul>

      {/* Desktop: tabla */}
      <div className="hidden overflow-hidden rounded-xl border border-border sm:block">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">Empresa</th>
              <th className="px-3 py-2 font-medium">Rubro</th>
              <th className="px-3 py-2 font-medium">Ciudad</th>
              <th className="px-3 py-2 font-medium">Correo</th>
              <th className="px-3 py-2 text-right font-medium">Empleados</th>
              <th className="px-3 py-2 text-right font-medium">Reseñas</th>
              <th className="px-3 py-2 font-medium">Etapa</th>
              <th className="px-3 py-2 font-medium">Secuencia</th>
              <th className="px-3 py-2 font-medium">Seguir</th>
              {isAdmin && <th className="px-3 py-2 font-medium">Asesor</th>}
              <th className="px-3 py-2 text-right font-medium">Prioridad</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((r) => (
              <tr key={r.id} onClick={() => setOpenId(r.id)} className="cursor-pointer hover:bg-muted/40">
                <td className="max-w-64 truncate px-3 py-2 font-medium text-foreground">{r.name}</td>
                <td className="max-w-40 truncate px-3 py-2 text-muted-foreground">{r.category ?? "—"}</td>
                <td className="px-3 py-2 text-muted-foreground">{r.city ?? "—"}</td>
                <td className="px-3 py-2"><EmailBadge row={r} /></td>
                <td className="px-3 py-2 text-right tabular-nums">{r.employees_est ?? "—"}</td>
                <td className="px-3 py-2 text-right tabular-nums">{r.reviews}</td>
                <td className="px-3 py-2">
                  <span className={`rounded-full px-2 py-0.5 text-xs ${STAGE_CLASS[r.stage]}`}>{STAGE_LABELS[r.stage]}</span>
                </td>
                <td className="px-3 py-2"><OutreachBadge row={r} sequences={sequences} /></td>
                <td className="px-3 py-2 text-xs text-muted-foreground">{followupLabel(r.next_followup_at)}</td>
                {isAdmin && (
                  <td className="px-3 py-2 text-xs text-muted-foreground">
                    {r.assigned_agent_id ? names[r.assigned_agent_id] ?? "—" : "Sin asignar"}
                  </td>
                )}
                <td className={`px-3 py-2 text-right font-semibold tabular-nums ${priorityClass(r.priority)}`}>{r.priority}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <CompanyDetailSheet
        companyId={openId}
        onClose={() => setOpenId(null)}
        sellerName={sellerName}
        isAdmin={isAdmin}
        asesores={asesores}
        names={names}
      />
    </>
  );
}
