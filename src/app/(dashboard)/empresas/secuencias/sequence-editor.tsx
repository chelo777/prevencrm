"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowLeft, ArrowUp, Eye, Flag, ListTodo, Loader2, Mail, Plus, Send, Trash2, Users } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { lintEmail } from "@/lib/outreach/email-lint";
import type { EmailStyle } from "@/lib/outreach/email-style";
import { TEMPLATE_VARIABLES } from "@/lib/outreach/render";
import {
  MAX_EMAILS,
  MAX_STEPS,
  validateSequence,
  type EntryFilter,
  type SequenceInput,
  type StepCondition,
  type StepInput,
  type StepKind,
  type StepStage,
} from "@/lib/outreach/sequence-model";
import { cn } from "@/lib/utils";
import { EmailPreview, sendTestEmail } from "../email-preview";
import { areaCls, btnCls, fieldCls, labelCls, primaryCls } from "../ui";

type Step = StepInput & { key: number };
type Draft = Omit<SequenceInput, "steps"> & { steps: Step[] };

const KINDS: Record<StepKind, { label: string; hint: string; icon: typeof Mail }> = {
  email: { label: "Correo", hint: "Sale solo desde la casilla de empresas", icon: Mail },
  task: { label: "Tarea para el asesor", hint: "Le llega un aviso, por ejemplo para llamar", icon: ListTodo },
  set_stage: { label: "Cambiar etapa", hint: "Mueve la empresa a Contactado o Descartado", icon: Flag },
};

function blank(kind: StepKind, wait: number, firstSubject: string): StepInput {
  if (kind === "email") {
    const subject = firstSubject && !/^re:/i.test(firstSubject) ? `Re: ${firstSubject}` : firstSubject;
    return { kind, wait_days: wait, subject, body: "", config: {}, condition: null };
  }
  return { kind, wait_days: wait, subject: null, body: null, config: kind === "task" ? { title: "Llamar" } : { stage: "contactado" }, condition: null };
}

export function SequenceEditor({
  id,
  initial,
  live,
  style,
  sellerName,
  testMode,
  testRecipient,
}: {
  id: string | null;
  initial: SequenceInput;
  /** Empresas que están recorriendo la secuencia ahora. */
  live: number;
  style: EmailStyle;
  sellerName: string;
  testMode: boolean;
  testRecipient: string | null;
}) {
  const router = useRouter();
  const nextKey = useRef(initial.steps.length);
  const [draft, setDraft] = useState<Draft>(() => ({ ...initial, steps: initial.steps.map((s, i) => ({ ...s, key: i })) }));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [preview, setPreview] = useState<Step | null>(null);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function change(patch: Partial<Draft>) {
    setDraft((d) => ({ ...d, ...patch }));
    setDirty(true);
  }
  const setStep = (key: number, patch: Partial<StepInput>) => {
    setDraft((d) => ({ ...d, steps: d.steps.map((s) => (s.key === key ? { ...s, ...patch } : s)) }));
    setDirty(true);
  };
  function add(kind: StepKind, at: number) {
    const first = draft.steps.find((s) => s.kind === "email")?.subject ?? "";
    const steps = [...draft.steps];
    steps.splice(at, 0, { ...blank(kind, at === 0 ? 0 : 3, first), key: nextKey.current++ });
    change({ steps });
  }
  function move(i: number, by: number) {
    const steps = [...draft.steps];
    [steps[i], steps[i + by]] = [steps[i + by], steps[i]];
    change({ steps });
  }

  async function save() {
    // Mismas reglas que el servidor, para avisar sin ida y vuelta.
    const v = validateSequence(draft);
    if (!v.ok) {
      toast.error(v.error);
      return;
    }
    setBusy("save");
    try {
      const res = await fetch("/api/outreach/sequences", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, ...v.value }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error ?? "No se pudo guardar");
        return;
      }
      setDirty(false);
      toast.success("Secuencia guardada");
      router.push("/empresas/secuencias");
      router.refresh();
    } catch {
      toast.error("No hay conexión. Lo que escribiste sigue acá.");
    } finally {
      setBusy(null);
    }
  }

  async function test(s: Step) {
    setBusy(`test-${s.key}`);
    const r = await sendTestEmail({ subject: s.subject ?? "", body: s.body ?? "" });
    if (r.ok) toast.success(r.message);
    else toast.error(r.message);
    setBusy(null);
  }

  const emails = draft.steps.filter((s) => s.kind === "email").length;
  const days = draft.steps.reduce((n, s, i) => n + (i === 0 ? 0 : s.wait_days || 0), 0);

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
      <div className="flex flex-col gap-3">
        <Link
          href="/empresas/secuencias"
          onClick={(e) => {
            if (dirty && !window.confirm("Hay cambios sin guardar. ¿Salir igual?")) e.preventDefault();
          }}
          className="inline-flex min-h-11 items-center gap-1 self-start text-sm text-muted-foreground hover:text-foreground sm:min-h-0"
        >
          <ArrowLeft className="size-4" /> Secuencias
        </Link>
        <h1 className="text-xl font-semibold">{id ? "Editar secuencia" : "Nueva secuencia"}</h1>
        <label className={labelCls}>
          Nombre
          <input value={draft.name} maxLength={120} placeholder="Ej.: Estudios contables de Córdoba" onChange={(e) => change({ name: e.target.value })} className={fieldCls} />
        </label>
        <label className={labelCls}>
          Nota interna (opcional)
          <input value={draft.description ?? ""} maxLength={300} onChange={(e) => change({ description: e.target.value })} className={fieldCls} />
        </label>
        <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-0">
          <input type="checkbox" checked={draft.active} onChange={(e) => change({ active: e.target.checked })} className="size-4" /> Activa
        </label>
        {live > 0 && (
          <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-200">
            {live} {live === 1 ? "empresa está" : "empresas están"} recorriendo esta secuencia. Cada una sigue desde el número de paso en el que iba: si agregás, quitás o movés pasos, puede repetir o saltear alguno.
          </p>
        )}
      </div>

      <StartCard draft={draft} change={change} testMode={testMode} />

      <ol className="flex flex-col">
        {draft.steps.map((s, i) => (
          <li key={s.key} className="flex flex-col">
            <Connector disabled={draft.steps.length >= MAX_STEPS} emailsFull={emails >= MAX_EMAILS} onAdd={(k) => add(k, i)}>
              {i > 0 && (
                <label className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 text-xs text-muted-foreground">
                  Esperar
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={60}
                    value={s.wait_days}
                    onChange={(e) => setStep(s.key, { wait_days: Number.parseInt(e.target.value || "0", 10) })}
                    className="min-h-11 w-12 bg-transparent text-center text-sm font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50 sm:min-h-8"
                  />
                  {s.wait_days === 1 ? "día" : "días"}
                </label>
              )}
            </Connector>
            <StepCard
              step={s}
              index={i}
              total={draft.steps.length}
              set={(p) => setStep(s.key, p)}
              move={(by) => move(i, by)}
              remove={() => change({ steps: draft.steps.filter((x) => x.key !== s.key) })}
              onPreview={() => setPreview(s)}
              onTest={testRecipient ? () => void test(s) : null}
              testing={busy === `test-${s.key}`}
              testRecipient={testRecipient}
            />
          </li>
        ))}
      </ol>
      <Connector disabled={draft.steps.length >= MAX_STEPS} emailsFull={emails >= MAX_EMAILS} onAdd={(k) => add(k, draft.steps.length)} last />

      <section className="rounded-xl bg-muted/50 p-4 text-sm">
        <h2 className="font-semibold">La secuencia se corta sola si la empresa…</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
          <li>responde un correo: pasa a oportunidad y te avisa,</li>
          <li>pide la baja o su correo rebota,</li>
          <li>pasa a Respondió, Reunión, Cliente o Descartado.</li>
        </ul>
      </section>

      <div className="sticky -bottom-4 z-10 sm:-bottom-6 -mx-4 flex items-center justify-between gap-3 border-t border-border bg-background px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        <p className="text-xs text-muted-foreground tabular-nums">
          {emails} {emails === 1 ? "correo" : "correos"} en {days} {days === 1 ? "día" : "días"}
          {dirty ? " · sin guardar" : ""}
        </p>
        <button type="button" onClick={save} disabled={busy !== null} className={primaryCls}>
          {busy === "save" && <Loader2 className="size-4 animate-spin" />} Guardar secuencia
        </button>
      </div>

      <Dialog open={preview !== null} onOpenChange={(v) => !v && setPreview(null)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogTitle>Vista previa</DialogTitle>
          {preview && <EmailPreview subject={preview.subject ?? ""} body={preview.body ?? ""} style={style} sellerName={sellerName} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function StartCard({ draft, change, testMode }: { draft: Draft; change: (p: Partial<Draft>) => void; testMode: boolean }) {
  const auto = draft.trigger_type === "auto";
  const f = draft.entry_filter;
  const [count, setCount] = useState<number | null>(null);
  const query = new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][]).toString();

  useEffect(() => {
    if (!auto) return;
    const ctl = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/outreach/sequences/matches?${query}`, { signal: ctl.signal })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => setCount(typeof d?.count === "number" ? d.count : null))
        .catch(() => {});
    }, 500);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [auto, query]);

  const setFilter = (p: Partial<Record<keyof EntryFilter, string>>) => {
    const next = Object.fromEntries(Object.entries({ ...f, ...p }).filter(([, v]) => v)) as EntryFilter;
    change({ entry_filter: next });
  };

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <h2 className="flex items-center gap-2 text-sm font-semibold"><Users className="size-4 text-muted-foreground" /> Cómo entran las empresas</h2>
      <div className="grid gap-2 sm:grid-cols-2">
        {([["manual", "A mano", "Las elegís desde la lista o la ficha"], ["auto", "Automático", "Entran solas las nuevas que cumplan el filtro"]] as const).map(([k, l, d]) => (
          <button
            key={k}
            type="button"
            aria-pressed={draft.trigger_type === k}
            onClick={() => change({ trigger_type: k })}
            className={cn("rounded-lg border p-3 text-left", draft.trigger_type === k ? "border-primary bg-primary/5" : "border-border hover:bg-muted")}
          >
            <span className="block text-sm font-medium">{l}</span>
            <span className="block text-xs text-muted-foreground">{d}</span>
          </button>
        ))}
      </div>
      {auto && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={labelCls}>Rubro contiene<input value={f.rubro ?? ""} maxLength={80} placeholder="Cualquiera" onChange={(e) => setFilter({ rubro: e.target.value })} className={fieldCls} /></label>
            <label className={labelCls}>Ciudad contiene<input value={f.ciudad ?? ""} maxLength={80} placeholder="Cualquiera" onChange={(e) => setFilter({ ciudad: e.target.value })} className={fieldCls} /></label>
            <label className={labelCls}>
              Tamaño
              <select value={f.emp ?? ""} onChange={(e) => setFilter({ emp: e.target.value })} className={fieldCls}>
                <option value="">Cualquiera</option>
                <option value="10">10 o más empleados</option>
                <option value="50">50 o más empleados</option>
              </select>
            </label>
            <label className={labelCls}>
              Empresas nuevas por día, como máximo
              <input type="number" inputMode="numeric" min={1} max={100} value={draft.daily_enroll_cap} onChange={(e) => change({ daily_enroll_cap: Number.parseInt(e.target.value || "0", 10) })} className={fieldCls} />
            </label>
          </div>
          <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-0">
            <input type="checkbox" checked={f.wa === "1"} onChange={(e) => setFilter({ wa: e.target.checked ? "1" : "" })} className="size-4" /> Solo con WhatsApp público
          </label>
          <p className="text-sm">
            {count === null ? "Contando empresas…" : <><strong className="tabular-nums">{count}</strong> {count === 1 ? "empresa cumple" : "empresas cumplen"} hoy</>}
            <span className="block text-xs text-muted-foreground">Solo entran las que están en etapa Nuevo, con correo verificado y que nunca pasaron por una secuencia.</span>
          </p>
          {testMode && (
            <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-200">
              Mientras el modo prueba esté activado no entra ninguna empresa sola. Empieza cuando se pase a envío real.
            </p>
          )}
        </>
      )}
    </section>
  );
}

function Connector({
  children,
  onAdd,
  disabled,
  emailsFull,
  last = false,
}: {
  children?: React.ReactNode;
  onAdd: (k: StepKind) => void;
  disabled: boolean;
  emailsFull: boolean;
  last?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className={cn("flex flex-col items-center", last && "-mt-5")}>
      <span className="h-3 w-px bg-border" />
      <div className="flex items-center gap-2">
        {children}
        {!disabled && (
          <button
            type="button"
            aria-expanded={open}
            aria-label="Agregar un paso acá"
            onClick={() => setOpen((v) => !v)}
            className={cn("inline-flex items-center justify-center gap-1 rounded-full border border-dashed border-border bg-card text-muted-foreground hover:border-primary hover:text-foreground", last ? "min-h-11 px-4 text-sm sm:min-h-9" : "size-11 sm:size-8")}
          >
            <Plus className="size-4" /> {last && "Agregar paso"}
          </button>
        )}
      </div>
      {open && !disabled && (
        <div className="mt-2 grid w-full gap-2 sm:grid-cols-3">
          {(Object.keys(KINDS) as StepKind[]).map((k) => {
            const { label, hint, icon: Icon } = KINDS[k];
            const full = k === "email" && emailsFull;
            return (
              <button
                key={k}
                type="button"
                disabled={full}
                onClick={() => {
                  onAdd(k);
                  setOpen(false);
                }}
                className="flex items-start gap-2 rounded-lg border border-border bg-card p-3 text-left hover:border-primary/50 hover:bg-muted disabled:opacity-50"
              >
                <Icon className="mt-0.5 size-4 shrink-0 text-primary" />
                <span>
                  <span className="block text-sm font-medium">{label}</span>
                  <span className="block text-xs text-muted-foreground">{full ? `Ya hay ${MAX_EMAILS} correos, es el máximo` : hint}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}
      {!last && <span className="h-3 w-px bg-border" />}
    </div>
  );
}

function StepCard({
  step: s,
  index,
  total,
  set,
  move,
  remove,
  onPreview,
  onTest,
  testing,
  testRecipient,
}: {
  step: Step;
  index: number;
  total: number;
  set: (p: Partial<StepInput>) => void;
  move: (by: number) => void;
  remove: () => void;
  onPreview: () => void;
  onTest: (() => void) | null;
  testing: boolean;
  testRecipient: string | null;
}) {
  const body = useRef<HTMLTextAreaElement>(null);
  const { label, icon: Icon } = KINDS[s.kind];
  const tips = s.kind === "email" && (s.body ?? "").trim() ? lintEmail(s.subject ?? "", s.body ?? "") : [];
  const icon = "inline-flex size-11 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30 sm:size-8";

  function insert(v: string) {
    const el = body.current;
    const text = s.body ?? "";
    const from = el?.selectionStart ?? text.length;
    const to = el?.selectionEnd ?? from;
    set({ body: text.slice(0, from) + v + text.slice(to) });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(from + v.length, from + v.length);
    });
  }

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex min-w-0 items-center gap-2 text-sm font-semibold">
          <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><Icon className="size-4" /></span>
          <span className="truncate">{index + 1}. {label}</span>
        </h3>
        <div className="flex shrink-0">
          <button type="button" aria-label="Subir paso" disabled={index === 0} onClick={() => move(-1)} className={icon}><ArrowUp className="size-4" /></button>
          <button type="button" aria-label="Bajar paso" disabled={index === total - 1} onClick={() => move(1)} className={icon}><ArrowDown className="size-4" /></button>
          <button type="button" aria-label="Quitar paso" disabled={total === 1} onClick={remove} className={icon}><Trash2 className="size-4" /></button>
        </div>
      </div>

      {s.kind === "email" && (
        <>
          <label className={labelCls}>
            Asunto
            <input value={s.subject ?? ""} maxLength={200} onChange={(e) => set({ subject: e.target.value })} className={fieldCls} />
          </label>
          <label className={labelCls}>
            Mensaje
            <textarea ref={body} value={s.body ?? ""} rows={9} maxLength={5000} onChange={(e) => set({ body: e.target.value })} className={areaCls} />
          </label>
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            Insertar:
            {TEMPLATE_VARIABLES.map((v) => (
              <button key={v} type="button" onClick={() => insert(v)} className="min-h-11 rounded-full border border-border px-3 text-foreground hover:bg-muted sm:min-h-7">
                {v.slice(1, -1)}
              </button>
            ))}
          </div>
          {tips.length > 0 && (
            <ul className="list-disc space-y-0.5 rounded-lg bg-amber-500/10 py-2 pr-3 pl-7 text-xs text-amber-800 dark:text-amber-200">
              {tips.map((t) => <li key={t}>{t}</li>)}
            </ul>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={onPreview} className={btnCls}><Eye className="size-4" /> Vista previa</button>
            {onTest && (
              <button type="button" onClick={onTest} disabled={testing} title={`Se envía a ${testRecipient}`} className={btnCls}>
                {testing ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />} Enviarme una prueba
              </button>
            )}
          </div>
        </>
      )}
      {s.kind === "task" && (
        <label className={labelCls}>
          Qué tiene que hacer
          <input value={s.config.title ?? ""} maxLength={120} onChange={(e) => set({ config: { title: e.target.value } })} className={fieldCls} />
          <span>Le llega un aviso con el teléfono y la empresa queda en “Para seguir hoy”.</span>
        </label>
      )}
      {s.kind === "set_stage" && (
        <label className={labelCls}>
          Pasa a la etapa
          <select value={s.config.stage ?? "contactado"} onChange={(e) => set({ config: { stage: e.target.value as StepStage } })} className={fieldCls}>
            <option value="contactado">Contactado</option>
            <option value="descartado">Descartado (tiene que ser el último paso)</option>
          </select>
        </label>
      )}
      <Condition value={s.condition} onChange={(condition) => set({ condition })} />
    </div>
  );
}

function Condition({ value, onChange }: { value: StepCondition | null; onChange: (c: StepCondition | null) => void }) {
  const kind = value?.has_phone ? "phone" : value?.whatsapp_public ? "wa" : value?.min_employees ? "emp" : "";
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
      <label className="flex min-w-0 flex-1 items-center gap-2 sm:flex-none">
        A quién
        <select
          value={kind}
          onChange={(e) => {
            const k = e.target.value;
            onChange(k === "phone" ? { has_phone: true } : k === "wa" ? { whatsapp_public: true } : k === "emp" ? { min_employees: 10 } : null);
          }}
          className={cn(fieldCls, "min-w-0 sm:w-64")}
        >
          <option value="">Todas las empresas</option>
          <option value="phone">Solo si tiene teléfono</option>
          <option value="wa">Solo si tiene WhatsApp público</option>
          <option value="emp">Solo desde cierta cantidad de empleados</option>
        </select>
      </label>
      {kind === "emp" && (
        <label className="flex items-center gap-2">
          <input type="number" inputMode="numeric" min={1} value={value?.min_employees ?? 10} onChange={(e) => onChange({ min_employees: Math.max(1, Number.parseInt(e.target.value || "1", 10)) })} className={cn(fieldCls, "w-20 sm:w-20")} />
          o más
        </label>
      )}
      {kind && <span>Las demás saltean este paso y siguen.</span>}
    </div>
  );
}
