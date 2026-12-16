"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus, Send, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { SequenceTemplate, StepDraft } from "@/lib/outreach/templates";

export interface SequenceRow {
  id: string;
  name: string;
  active: boolean;
  steps: (StepDraft & { position: number })[];
}

interface Draft {
  id: string | null;
  name: string;
  active: boolean;
  steps: StepDraft[];
}

const input = "min-h-11 rounded-lg border border-border bg-card px-2 text-sm text-foreground sm:min-h-9";
const btn =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-medium text-foreground hover:bg-muted disabled:opacity-50 sm:min-h-9";

export function SequenceEditor({
  sequences,
  templates,
  variables,
  canEdit,
  testRecipient,
}: {
  sequences: SequenceRow[];
  templates: SequenceTemplate[];
  variables: string[];
  canEdit: boolean;
  testRecipient: string | null;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  function edit(s: SequenceRow) {
    setDraft({ id: s.id, name: s.name, active: s.active, steps: s.steps.map(({ wait_days, subject, body }) => ({ wait_days, subject, body })) });
  }
  function fromTemplate(key: string) {
    const t = templates.find((x) => x.key === key);
    if (t) setDraft({ id: null, name: t.name, active: true, steps: t.steps.map((s) => ({ ...s })) });
  }
  function setStep(i: number, patch: Partial<StepDraft>) {
    if (!draft) return;
    setDraft({ ...draft, steps: draft.steps.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  }

  async function save() {
    if (!draft) return;
    setBusy("save");
    try {
      const res = await fetch("/api/outreach/sequences", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error ?? "No se pudo guardar");
        return;
      }
      toast.success("Secuencia guardada");
      setDraft(null);
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  async function sendTest(i: number) {
    if (!draft) return;
    setBusy(`test-${i}`);
    try {
      const res = await fetch("/api/outreach/sequences/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subject: draft.steps[i].subject, body: draft.steps[i].body }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) toast.error(d.error ?? "No se pudo enviar la prueba");
      else toast.success(`Prueba enviada a ${d.to}`);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {!draft && (
        <>
          {sequences.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
              Todavía no hay secuencias. Creá la primera a partir de una plantilla.
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {sequences.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card p-3">
                  <div>
                    <p className="font-medium">{s.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {s.steps.length} correos · {s.active ? "activa" : "pausada"} · esperas:{" "}
                      {s.steps.map((x, i) => (i === 0 ? "día 0" : `+${x.wait_days}d`)).join(", ")}
                    </p>
                  </div>
                  {canEdit && (
                    <button type="button" onClick={() => edit(s)} className={btn}>
                      Editar
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {canEdit && (
            <label className="flex flex-col gap-1 text-xs text-muted-foreground sm:max-w-sm">
              Nueva secuencia desde plantilla
              <select defaultValue="" onChange={(e) => e.target.value && fromTemplate(e.target.value)} className={input}>
                <option value="">Elegí un rubro…</option>
                {templates.map((t) => (
                  <option key={t.key} value={t.key}>{t.label}</option>
                ))}
              </select>
            </label>
          )}
        </>
      )}

      {draft && (
        <div className="flex flex-col gap-4">
          <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              Nombre
              <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className={input} maxLength={120} />
            </label>
            <label className="flex items-center gap-2 self-end text-sm">
              <input type="checkbox" checked={draft.active} onChange={(e) => setDraft({ ...draft, active: e.target.checked })} className="size-4" />
              Activa
            </label>
          </div>
          <p className="text-xs text-muted-foreground">
            Variables: {variables.join(" ")}. Al final de cada correo se agrega solo el aviso de fuentes públicas y el
            enlace de baja. Texto plano: sin imágenes ni formato, llega mejor a la bandeja de entrada.
          </p>

          {draft.steps.map((s, i) => (
            <div key={i} className="flex flex-col gap-2 rounded-xl border border-border bg-card p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold">Correo {i + 1}</p>
                {i > 0 && (
                  <label className="flex items-center gap-2 text-xs text-muted-foreground">
                    Esperar
                    <input
                      type="number"
                      min={0}
                      max={60}
                      value={s.wait_days}
                      onChange={(e) => setStep(i, { wait_days: Number.parseInt(e.target.value || "0", 10) })}
                      className={`${input} w-20`}
                    />
                    días después del anterior
                  </label>
                )}
              </div>
              <input value={s.subject} onChange={(e) => setStep(i, { subject: e.target.value })} className={input} maxLength={200} aria-label={`Asunto del correo ${i + 1}`} />
              <textarea value={s.body} onChange={(e) => setStep(i, { body: e.target.value })} rows={10} maxLength={5000} className="rounded-lg border border-border bg-card p-2 text-sm" aria-label={`Cuerpo del correo ${i + 1}`} />
              <div className="flex flex-wrap gap-2">
                {testRecipient && (
                  <button type="button" onClick={() => sendTest(i)} disabled={busy !== null} className={btn} title={`Se envía a ${testRecipient}`}>
                    {busy === `test-${i}` ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
                    Enviarme una prueba
                  </button>
                )}
                {draft.steps.length > 1 && (
                  <button type="button" onClick={() => setDraft({ ...draft, steps: draft.steps.filter((_, j) => j !== i) })} className={btn}>
                    <Trash2 className="size-4" /> Quitar
                  </button>
                )}
              </div>
            </div>
          ))}

          <div className="flex flex-wrap gap-2">
            {draft.steps.length < 6 && (
              <button
                type="button"
                onClick={() => setDraft({ ...draft, steps: [...draft.steps, { wait_days: 4, subject: draft.steps[0]?.subject ? `Re: ${draft.steps[0].subject}` : "", body: "" }] })}
                className={btn}
              >
                <Plus className="size-4" /> Agregar correo
              </button>
            )}
            <button type="button" onClick={save} disabled={busy !== null} className={`${btn} border-primary/40`}>
              {busy === "save" && <Loader2 className="size-4 animate-spin" />} Guardar secuencia
            </button>
            <button type="button" onClick={() => setDraft(null)} disabled={busy !== null} className={btn}>
              Cancelar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
