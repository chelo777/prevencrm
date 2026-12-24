"use client";

import { useState } from "react";
import { Loader2, Send, Square } from "lucide-react";
import { toast } from "sonner";

export interface OutreachData {
  enrollments: {
    id: string;
    sequence_id: string;
    email: string;
    status: string;
    stop_reason: string | null;
    next_step: number;
    next_send_at: string | null;
    last_sent_at: string | null;
    replied_at: string | null;
    created_at: string;
  }[];
  messages: {
    id: string;
    enrollment_id: string;
    step_position: number;
    subject: string;
    to_email: string;
    delivered_to: string;
    test_mode: boolean;
    status: string;
    sent_at: string;
  }[];
  sequences: { id: string; name: string; active: boolean }[];
}

const STATUS_LABEL: Record<string, string> = {
  active: "En curso",
  sending: "Enviando",
  replied: "Respondió",
  bounced: "Rebotó",
  unsubscribed: "Pidió la baja",
  stopped: "Detenida",
  finished: "Terminada sin respuesta",
  failed: "Con error",
};
const STATUS_CLASS: Record<string, string> = {
  active: "bg-blue-500/15 text-blue-700 dark:text-blue-300",
  sending: "bg-blue-500/15 text-blue-700 dark:text-blue-300",
  replied: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  bounced: "bg-red-500/15 text-red-700 dark:text-red-300",
  unsubscribed: "bg-red-500/10 text-red-700 dark:text-red-300",
  stopped: "bg-muted text-muted-foreground",
  finished: "bg-muted text-muted-foreground",
  failed: "bg-red-500/15 text-red-700 dark:text-red-300",
};
const MSG_STATUS: Record<string, string> = { sent: "enviado", replied: "respondido", bounced: "rebotó" };

function fmt(iso: string | null) {
  if (!iso) return "";
  return new Date(iso).toLocaleString("es-AR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

export function OutreachSection({
  companyId,
  data,
  emails,
  canEnroll,
  onChanged,
}: {
  companyId: string;
  data: OutreachData;
  emails: { email: string; verify_status: string }[];
  canEnroll: boolean;
  onChanged: () => void;
}) {
  const live = data.enrollments.find((e) => e.status === "active" || e.status === "sending");
  const last = live ?? data.enrollments[0];
  const usable = emails.filter((e) => e.verify_status !== "invalid");
  const activeSeqs = data.sequences.filter((s) => s.active);
  const [seqId, setSeqId] = useState(activeSeqs[0]?.id ?? "");
  const [email, setEmail] = useState(usable.find((e) => e.verify_status === "valid")?.email ?? usable[0]?.email ?? "");
  const [busy, setBusy] = useState<string | null>(null);
  // Los de prueba fueron a la casilla de pruebas: no cuentan como contacto.
  const contactedBefore = data.messages.some((m) => !m.test_mode);
  const seqName = (id: string) => data.sequences.find((s) => s.id === id)?.name ?? "Secuencia";

  async function call(url: string, body: Record<string, unknown>, kind: string) {
    setBusy(kind);
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error ?? "No se pudo completar");
        return;
      }
      if (kind === "enroll") {
        if (d.enrolled > 0) toast.success("Inscripta: el primer paso sale en el próximo turno");
        else toast.error(`No se inscribió (${Object.keys(d.skipped ?? {}).join(", ").replace(/_/g, " ") || "sin motivo"})`);
      } else toast.success("Secuencia detenida");
      onChanged();
    } finally {
      setBusy(null);
    }
  }

  const btn =
    "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-medium text-foreground hover:bg-muted disabled:opacity-50 sm:min-h-9";

  return (
    <section className="flex max-w-xl flex-col gap-3">
      <h3 className="text-sm font-semibold">Secuencia automática</h3>

      {last && (
        <div className="flex flex-col gap-1 rounded-lg border border-border p-2 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full px-2 py-0.5 text-xs ${STATUS_CLASS[last.status] ?? ""}`}>{STATUS_LABEL[last.status] ?? last.status}</span>
            <span className="text-xs text-muted-foreground">{seqName(last.sequence_id)} · {last.email}</span>
          </div>
          {live?.next_send_at && (
            <p className="text-xs text-muted-foreground">Próximo paso (n.º {live.next_step}): desde {fmt(live.next_send_at)}, en horario hábil</p>
          )}
          {last.replied_at && <p className="text-xs text-muted-foreground">Respondió el {fmt(last.replied_at)}</p>}
        </div>
      )}

      {data.messages.length > 0 && (
        <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
          {data.messages.map((m) => (
            <li key={m.id}>
              {fmt(m.sent_at)} · correo {m.step_position} · “{m.subject}” · {MSG_STATUS[m.status] ?? m.status}
              {m.test_mode ? ` · prueba (fue a ${m.delivered_to})` : ""}
            </li>
          ))}
        </ul>
      )}

      {live && (
        <button type="button" onClick={() => call("/api/outreach/stop", { companyId }, "stop")} disabled={busy !== null} className={btn}>
          {busy === "stop" ? <Loader2 className="size-4 animate-spin" /> : <Square className="size-4" />} Detener secuencia
        </button>
      )}

      {!live && canEnroll && !contactedBefore && (
        activeSeqs.length === 0 ? (
          <p className="text-xs text-muted-foreground">Todavía no hay secuencias activas. Un admin las crea en “Secuencias”.</p>
        ) : usable.length === 0 ? (
          <p className="text-xs text-muted-foreground">Sin correo utilizable para inscribirla.</p>
        ) : (
          <div className="flex flex-col gap-2">
            <select value={seqId} onChange={(e) => setSeqId(e.target.value)} className="min-h-11 rounded-lg border border-border bg-card px-2 text-sm sm:min-h-9" aria-label="Secuencia">
              {activeSeqs.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
            <select value={email} onChange={(e) => setEmail(e.target.value)} className="min-h-11 rounded-lg border border-border bg-card px-2 text-sm sm:min-h-9" aria-label="Correo">
              {usable.map((e) => (
                <option key={e.email} value={e.email}>
                  {e.email} {e.verify_status === "valid" ? "(verificado)" : e.verify_status === "risky" ? "(dudoso)" : "(sin verificar)"}
                </option>
              ))}
            </select>
            <button type="button" onClick={() => call("/api/outreach/enroll", { sequenceId: seqId, companyIds: [companyId], email }, "enroll")} disabled={!seqId || !email || busy !== null} className={`${btn} border-primary/40`}>
              {busy === "enroll" ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />} Inscribir en la secuencia
            </button>
          </div>
        )
      )}
      {!live && contactedBefore && (
        <p className="text-xs text-muted-foreground">Ya se le escribió antes: no se vuelve a inscribir para no insistir.</p>
      )}
    </section>
  );
}
