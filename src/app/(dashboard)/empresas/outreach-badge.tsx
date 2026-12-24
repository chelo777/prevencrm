import type { CompanyRow } from "./company-list";

export interface SequenceInfo {
  name: string;
  /** Correos de la secuencia (sin contar tareas). */
  steps: number;
}

const STATUS: Record<string, { label: string; cls: string }> = {
  active: { label: "en curso", cls: "bg-blue-500/15 text-blue-700 dark:text-blue-300" },
  sending: { label: "enviando", cls: "bg-blue-500/15 text-blue-700 dark:text-blue-300" },
  replied: { label: "respondió", cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" },
  finished: { label: "sin respuesta", cls: "bg-muted text-muted-foreground" },
  bounced: { label: "rebotó", cls: "bg-red-500/15 text-red-700 dark:text-red-300" },
  unsubscribed: { label: "pidió la baja", cls: "bg-red-500/15 text-red-700 dark:text-red-300" },
  stopped: { label: "detenida", cls: "bg-muted text-muted-foreground" },
  failed: { label: "falló", cls: "bg-amber-500/15 text-amber-700 dark:text-amber-300" },
};

function shortDate(iso: string): string {
  return new Date(iso).toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}

// Estado de la secuencia de correos de una empresa: nombre, correo N de M y
// próximo envío. Sin secuencia → guion.
export function OutreachBadge({ row, sequences, compact = false }: { row: CompanyRow; sequences: Record<string, SequenceInfo>; compact?: boolean }) {
  if (!row.outreach_status) return compact ? null : <span className="text-xs text-muted-foreground">—</span>;
  const st = STATUS[row.outreach_status] ?? { label: row.outreach_status, cls: "bg-muted text-muted-foreground" };
  const seq = row.outreach_sequence_id ? sequences[row.outreach_sequence_id] : undefined;
  const progress = seq ? `${row.outreach_sent}/${seq.steps}` : `${row.outreach_sent}`;
  return (
    <span className="inline-flex flex-col gap-0.5">
      <span className="inline-flex items-center gap-1">
        <span className={`rounded-full px-2 py-0.5 text-xs ${st.cls}`}>{st.label}</span>
        <span className="text-xs tabular-nums text-muted-foreground" title="Correos enviados de la secuencia">{progress}</span>
      </span>
      {!compact && (
        <span className="max-w-40 truncate text-xs text-muted-foreground" title={seq?.name}>
          {seq?.name ?? "Secuencia borrada"}
          {row.outreach_next_at ? ` · próximo ${shortDate(row.outreach_next_at)}` : ""}
        </span>
      )}
    </span>
  );
}
