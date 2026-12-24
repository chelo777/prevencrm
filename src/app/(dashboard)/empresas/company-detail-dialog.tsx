"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, ExternalLink, Loader2, Mail, MessageCircle, Phone, Sparkles, StickyNote, X } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useAndroidBackClose } from "@/hooks/use-android-back";
import { durablePost } from "@/lib/durable-write-client";
import { toWhatsAppNumber } from "@/lib/leads/phone";
import { safeHttpUrl } from "@/lib/prospecting/maps";
import { COMPANY_STAGES, isCompanyStage, STAGE_LABELS, type CompanyStage } from "@/lib/prospecting/stages";
import { cn } from "@/lib/utils";
import { DEFAULT_TEMPLATE, fillTemplate, mailtoHref } from "./email-template";
import { OutreachSection, type OutreachData } from "./outreach-section";
import { areaCls, btnCls, fieldCls, labelCls } from "./ui";

export interface CompanyDetail {
  company: {
    id: string;
    name: string;
    category: string | null;
    industry: string | null;
    address: string | null;
    city: string | null;
    province: string | null;
    phone_e164: string | null;
    phone_valid: boolean;
    website: string | null;
    rating: number | null;
    reviews: number;
    whatsapp_public: boolean;
    employees_est: number | null;
    employees_source: string | null;
    linkedin_url: string | null;
    best_email: string | null;
    best_email_status: string;
    priority: number;
    stage: CompanyStage;
    assigned_agent_id: string | null;
    next_followup_at: string | null;
    enrich_status: string;
    deal_id: string | null;
  };
  emails: { id: string; email: string; kind: string; verify_status: string; source: string | null }[];
  notes: { id: string; body: string; created_at: string; user_id: string }[];
  history: { id: string; action: string; meta: Record<string, unknown> | null; created_at: string; user_id: string }[];
  outreach: OutreachData | null;
}

const VERIFY: Record<string, { label: string; cls: string }> = {
  valid: { label: "verificado", cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" },
  risky: { label: "dudoso", cls: "bg-amber-500/15 text-amber-700 dark:text-amber-300" },
  unknown: { label: "sin verificar", cls: "bg-muted text-muted-foreground" },
  invalid: { label: "inválido", cls: "bg-red-500/15 text-red-700 dark:text-red-300 line-through" },
};
const ACTION_LABEL: Record<string, string> = {
  company_stage_change: "Cambió la etapa",
  company_call: "Llamó",
  company_email_draft: "Abrió un correo",
  company_whatsapp: "Escribió por WhatsApp",
  company_converted: "Convirtió en oportunidad",
  company_assigned: "Cambió el asesor",
  company_updated: "Editó datos",
  company_enrolled: "Inscribió en una secuencia",
  company_replied: "La empresa respondió el correo",
  company_bounced: "El correo rebotó",
  company_unsubscribed: "Pidió la baja",
  company_sequence_stopped: "Detuvo la secuencia",
  company_task_created: "Tarea de la secuencia",
};
const FIELD_LABEL: Record<string, string> = {
  whatsapp_public: "WhatsApp",
  employees_est: "empleados",
  next_followup_at: "seguimiento",
};
// Ya se ven por otro lado: las notas y los correos con su asunto.
const HIDDEN_ACTIONS = new Set(["company_note", "company_email_sent"]);

const TZ = "America/Argentina/Buenos_Aires";
function fmtDate(iso: string) {
  return new Date(iso).toLocaleString("es-AR", { timeZone: TZ, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}
function toDateInput(iso: string | null) {
  return iso ? new Date(iso).toLocaleDateString("en-CA", { timeZone: TZ }) : "";
}
function inDays(n: number) {
  return new Date(Date.now() + n * 86400_000).toLocaleDateString("en-CA", { timeZone: TZ });
}

function describe(h: CompanyDetail["history"][number], names: Record<string, string>): string {
  const base = ACTION_LABEL[h.action] ?? h.action;
  const m = h.meta ?? {};
  if (h.action === "company_stage_change" && isCompanyStage(m.stage)) return `${base} a ${STAGE_LABELS[m.stage]}`;
  if (h.action === "company_assigned") return `${base}: ${m.agent_id ? (names[String(m.agent_id)] ?? "otro asesor") : "sin asignar"}`;
  if (h.action === "company_updated" && Array.isArray(m.fields)) {
    const f = [...new Set(m.fields.map((x) => FIELD_LABEL[String(x)]).filter(Boolean))];
    return f.length ? `${base}: ${f.join(", ")}` : base;
  }
  if (h.action === "company_task_created" && m.title) return `${base}: ${String(m.title)}`;
  if (h.action === "company_enrolled" && m.source === "auto") return "Entró sola en una secuencia";
  return base;
}

type Tab = "resumen" | "actividad" | "secuencia";

export function CompanyDetailDialog({
  companyId,
  onClose,
  onNavigate,
  siblings,
  sellerName,
  isAdmin,
  asesores,
  names,
}: {
  companyId: string | null;
  onClose: () => void;
  onNavigate: (id: string) => void;
  /** Empresas de la página, en orden: habilita anterior y siguiente. */
  siblings: string[];
  sellerName: string;
  isAdmin: boolean;
  asesores: { id: string; name: string }[];
  names: Record<string, string>;
}) {
  const open = Boolean(companyId);
  useAndroidBackClose(open, onClose);
  const pos = companyId ? siblings.indexOf(companyId) : -1;

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        showCloseButton={false}
        className="inset-0 top-0 left-0 flex h-dvh w-full max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none p-0 sm:inset-auto sm:top-1/2 sm:left-1/2 sm:h-[min(90dvh,860px)] sm:w-[calc(100%-2rem)] sm:max-w-5xl sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-xl"
      >
        {companyId && (
          <CompanyDetailBody
            key={companyId}
            companyId={companyId}
            onClose={onClose}
            prev={pos > 0 ? () => onNavigate(siblings[pos - 1]) : null}
            next={pos >= 0 && pos < siblings.length - 1 ? () => onNavigate(siblings[pos + 1]) : null}
            sellerName={sellerName}
            isAdmin={isAdmin}
            asesores={asesores}
            names={names}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

const iconBtn =
  "inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30 sm:size-9";

export function CompanyDetailBody({
  companyId,
  onClose,
  prev,
  next,
  sellerName,
  isAdmin,
  asesores,
  names,
}: {
  companyId: string;
  onClose: () => void;
  prev: (() => void) | null;
  next: (() => void) | null;
  sellerName: string;
  isAdmin: boolean;
  asesores: { id: string; name: string }[];
  names: Record<string, string>;
}) {
  const router = useRouter();
  const [detail, setDetail] = useState<CompanyDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("resumen");

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/prospecting/companies/${companyId}`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setError(data.error ?? "No se pudo abrir la empresa");
      else {
        setError(null);
        setDetail(data as CompanyDetail);
      }
    } catch {
      setError("No hay conexión. Probá de nuevo.");
    }
  }, [companyId]);

  useEffect(() => {
    void load();
  }, [load]);

  const c = detail?.company;

  /** `patch` se ve al instante y se revierte si el servidor lo rechaza. */
  async function post(
    id: string,
    url: string,
    body: Record<string, unknown>,
    o: { patch?: Partial<CompanyDetail["company"]>; inList?: boolean; ok?: string } = {},
  ) {
    const before = detail;
    if (o.patch && detail) setDetail({ ...detail, company: { ...detail.company, ...o.patch } });
    const r = await durablePost({ id, url, body });
    if (r.ok) {
      if (o.ok) toast.success(o.ok);
      void load();
      if (o.inList) router.refresh();
    } else if (!r.queued) {
      if (o.patch) setDetail(before);
      toast.error("No se pudo guardar (sin permiso)");
    }
    return r;
  }

  function touch(kind: "call" | "email_draft" | "whatsapp") {
    void durablePost({
      id: `company-touch:${companyId}:${kind}:${Date.now()}`,
      url: "/api/prospecting/companies/touch",
      body: { companyId, kind },
      quiet: true,
    }).then(() => {
      void load();
      router.refresh();
    });
  }

  async function addNote() {
    if (!note.trim()) return;
    setBusy("note");
    const r = await post(`company-note:${companyId}:${Date.now()}`, "/api/prospecting/companies/note", { companyId, body: note.trim() });
    if (r.ok || r.queued) setNote("");
    setBusy(null);
  }

  function setFollowup(date: string) {
    const followupAt = date ? `${date}T12:00:00-03:00` : null;
    void post(`company-followup:${companyId}`, "/api/prospecting/companies/update", { companyId, followupAt }, { patch: { next_followup_at: followupAt }, inList: true });
  }

  async function convert() {
    setBusy("convert");
    try {
      const res = await fetch("/api/prospecting/companies/convert", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? "No se pudo convertir");
        return;
      }
      toast.success(data.created ? "Oportunidad creada en el embudo Corporativo" : "Ya era una oportunidad");
      void load();
      router.refresh();
    } catch {
      toast.error("No hay conexión. Probá de nuevo.");
    } finally {
      setBusy(null);
    }
  }

  const timeline = useMemo(() => {
    if (!detail) return [];
    return [
      ...detail.notes.map((n) => ({ id: n.id, at: n.created_at, kind: "note" as const, text: n.body, who: names[n.user_id] ?? "" })),
      ...(detail.outreach?.messages ?? []).map((m) => ({
        id: m.id,
        at: m.sent_at,
        kind: "email" as const,
        text: `Correo enviado: “${m.subject}”`,
        who: m.test_mode ? `prueba, fue a ${m.delivered_to}` : m.to_email,
      })),
      ...detail.history
        .filter((h) => !HIDDEN_ACTIONS.has(h.action))
        .map((h) => ({ id: h.id, at: h.created_at, kind: "event" as const, text: describe(h, names), who: names[h.user_id] ?? "" })),
    ].sort((a, b) => b.at.localeCompare(a.at));
  }, [detail, names]);

  const vars = c ? { empresa: c.name, rubro: c.category?.toLowerCase() ?? null, ciudad: c.city, asesor: sellerName } : {};
  const email = detail?.emails.find((e) => e.verify_status === "valid") ?? detail?.emails.find((e) => e.verify_status !== "invalid");
  const canWhatsApp = Boolean(c?.phone_e164 && (c.whatsapp_public || c.stage === "respondio"));
  const searching = c?.enrich_status === "pending" || c?.enrich_status === "running";
  // Defensa en profundidad: los enlaces vienen de terceros; solo http/https al renderizar.
  const websiteHref = safeHttpUrl(c?.website);
  const linkedinHref = safeHttpUrl(c?.linkedin_url);

  const contact = c && (
    <>
      {c.phone_e164 ? (
        <a href={`tel:${c.phone_e164}`} onClick={() => touch("call")} className={btnCls}>
          <Phone className="size-4" /> Llamar
        </a>
      ) : (
        <span className={cn(btnCls, "opacity-50")}><Phone className="size-4" /> Sin teléfono</span>
      )}
      {canWhatsApp ? (
        <a
          href={`https://wa.me/${toWhatsAppNumber(c.phone_e164!.replace(/\D/g, ""))}`}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => touch("whatsapp")}
          className={btnCls}
        >
          <MessageCircle className="size-4" /> WhatsApp
        </a>
      ) : (
        <span className={cn(btnCls, "opacity-50")} title="Solo si la empresa publica su WhatsApp o ya respondió">
          <MessageCircle className="size-4" /> WhatsApp
        </span>
      )}
      {email ? (
        <a
          href={mailtoHref(email.email, fillTemplate(DEFAULT_TEMPLATE.subject, vars), fillTemplate(DEFAULT_TEMPLATE.body, vars))}
          onClick={() => touch("email_draft")}
          className={btnCls}
        >
          <Mail className="size-4" /> Correo
        </a>
      ) : (
        <span className={cn(btnCls, "opacity-50")}><Mail className="size-4" /> {searching ? "Buscando…" : "Sin correo"}</span>
      )}
    </>
  );

  const tabBtn = (t: Tab, label: string, on: boolean) => (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => setTab(t)}
      className={cn(
        "-mb-px min-h-11 flex-1 border-b-2 px-3 text-sm font-medium lg:flex-none",
        on ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
      )}
    >
      {label}
    </button>
  );

  return (
    <>
      <header className="flex shrink-0 items-start gap-1 border-b border-border py-2 pr-2 pl-4">
        <div className="min-w-0 flex-1 py-1">
          <DialogTitle className="truncate text-base leading-tight font-semibold sm:text-lg">{c?.name ?? "Empresa"}</DialogTitle>
          <DialogDescription className="mt-1 truncate text-xs sm:text-sm">
            {c ? [c.category, c.city, `prioridad ${c.priority}/100`].filter(Boolean).join(" · ") : "Cargando…"}
          </DialogDescription>
        </div>
        <button type="button" aria-label="Empresa anterior" onClick={prev ?? undefined} disabled={!prev} className={iconBtn}>
          <ChevronLeft className="size-5" />
        </button>
        <button type="button" aria-label="Empresa siguiente" onClick={next ?? undefined} disabled={!next} className={iconBtn}>
          <ChevronRight className="size-5" />
        </button>
        <button type="button" aria-label="Cerrar" onClick={onClose} className={iconBtn}>
          <X className="size-5" />
        </button>
      </header>

      {!c && (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-sm text-muted-foreground">
          {error ? (
            <>
              {error}
              <button type="button" onClick={() => void load()} className={btnCls}>Reintentar</button>
            </>
          ) : (
            <Loader2 className="size-5 animate-spin" />
          )}
        </div>
      )}

      {c && (
        <>
          <div className="flex shrink-0 border-b border-border lg:hidden">
            {tabBtn("resumen", "Resumen", tab === "resumen")}
            {tabBtn("actividad", "Actividad", tab === "actividad")}
            {tabBtn("secuencia", "Secuencia", tab === "secuencia")}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain lg:grid lg:grid-cols-[360px_1fr] lg:overflow-hidden">
            <div className={cn("flex-col gap-5 p-4 lg:flex lg:overflow-y-auto lg:border-r lg:border-border", tab === "resumen" ? "flex" : "hidden")}>
              <div className="hidden grid-cols-3 gap-2 sm:grid [&>*]:px-2">{contact}</div>
              {c.deal_id ? (
                <Link href="/pipelines" className={btnCls}>
                  <ExternalLink className="size-4" /> Ver oportunidad
                </Link>
              ) : (
                <button type="button" onClick={convert} disabled={busy === "convert"} className={cn(btnCls, "border-primary/40")}>
                  {busy === "convert" ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />} Convertir en oportunidad
                </button>
              )}

              <div className="flex flex-col gap-3">
                <label className={labelCls}>
                  Etapa
                  <select
                    value={c.stage}
                    onChange={(e) => {
                      const stage = e.target.value as CompanyStage;
                      void post(`company-stage:${c.id}`, "/api/prospecting/companies/stage", { companyId: c.id, stage }, { patch: { stage }, inList: true });
                    }}
                    className={fieldCls}
                  >
                    {COMPANY_STAGES.map((s) => (
                      <option key={s} value={s}>{STAGE_LABELS[s]}</option>
                    ))}
                  </select>
                </label>
                <div className="flex flex-col gap-1">
                  <label className={labelCls}>
                    Próximo seguimiento
                    <input type="date" value={toDateInput(c.next_followup_at)} onChange={(e) => setFollowup(e.target.value)} className={fieldCls} />
                  </label>
                  <div className="flex flex-wrap gap-1">
                    {[{ l: "Mañana", d: 1 }, { l: "En 3 días", d: 3 }, { l: "En 1 semana", d: 7 }].map((x) => (
                      <button key={x.d} type="button" onClick={() => setFollowup(inDays(x.d))} className="min-h-11 rounded-full border border-border px-3 text-xs text-muted-foreground hover:bg-muted hover:text-foreground sm:min-h-7">
                        {x.l}
                      </button>
                    ))}
                  </div>
                </div>
                {isAdmin && (
                  <label className={labelCls}>
                    Asesor
                    <select
                      value={c.assigned_agent_id ?? ""}
                      onChange={(e) => {
                        const agentId = e.target.value || null;
                        void post(`company-assign:${c.id}`, "/api/prospecting/companies/assign", { companyIds: [c.id], agentId }, { patch: { assigned_agent_id: agentId }, inList: true, ok: "Asignación guardada" });
                      }}
                      className={fieldCls}
                    >
                      <option value="">Sin asignar</option>
                      {asesores.map((a) => (
                        <option key={a.id} value={a.id}>{a.name}</option>
                      ))}
                    </select>
                  </label>
                )}
              </div>

              <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-4 gap-y-2.5 border-t border-border pt-4 text-sm">
                <dt className="text-muted-foreground">Teléfono</dt>
                <dd>{c.phone_e164 ?? "—"}{c.phone_e164 && !c.phone_valid ? " (revisar)" : ""}</dd>
                <dt className="text-muted-foreground">Correos</dt>
                <dd className="flex flex-col gap-1">
                  {detail!.emails.length === 0 && (searching ? "Buscando, se completa solo" : "—")}
                  {detail!.emails.map((e) => (
                    <span key={e.id} className="flex flex-wrap items-center gap-x-2">
                      <span className="break-all">{e.email}</span>
                      <span className={`rounded-full px-2 py-0.5 text-xs ${VERIFY[e.verify_status]?.cls ?? ""}`}>{VERIFY[e.verify_status]?.label ?? e.verify_status}</span>
                    </span>
                  ))}
                </dd>
                <dt className="text-muted-foreground">Web</dt>
                <dd className="truncate">
                  {websiteHref && c.website ? (
                    <a href={websiteHref} target="_blank" rel="noopener noreferrer" className="text-primary underline">{c.website.replace(/^https?:\/\//, "")}</a>
                  ) : "—"}
                </dd>
                {linkedinHref && (
                  <>
                    <dt className="text-muted-foreground">LinkedIn</dt>
                    <dd><a href={linkedinHref} target="_blank" rel="noopener noreferrer" className="text-primary underline">ver perfil</a></dd>
                  </>
                )}
                <dt className="text-muted-foreground">Dirección</dt>
                <dd>{c.address ?? "—"}</dd>
                <dt className="text-muted-foreground">Google</dt>
                <dd>{c.rating != null ? `${c.rating} ★ · ` : ""}{c.reviews} reseñas</dd>
                <dt className="text-muted-foreground">Empleados</dt>
                <dd className="flex items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    inputMode="numeric"
                    defaultValue={c.employees_est ?? ""}
                    key={`${c.id}-${c.employees_est}`}
                    onBlur={(e) => {
                      const v = e.target.value.trim();
                      const n = v === "" ? null : Number.parseInt(v, 10);
                      if (n === c.employees_est || (n !== null && Number.isNaN(n))) return;
                      void post(`company-emp:${c.id}`, "/api/prospecting/companies/update", { companyId: c.id, employeesEst: n }, { patch: { employees_est: n }, inList: true });
                    }}
                    className={cn(fieldCls, "w-24 sm:w-24")}
                    aria-label="Empleados estimados"
                  />
                  <span className="truncate text-xs text-muted-foreground">{c.employees_source ?? ""}</span>
                </dd>
              </dl>
              <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-0">
                <input
                  type="checkbox"
                  checked={c.whatsapp_public}
                  onChange={(e) => void post(`company-wa:${c.id}`, "/api/prospecting/companies/update", { companyId: c.id, whatsappPublic: e.target.checked }, { patch: { whatsapp_public: e.target.checked } })}
                  className="size-4 shrink-0"
                />
                Publica este número como WhatsApp
              </label>
            </div>

            <div className={cn("min-w-0 flex-col lg:flex lg:min-h-0", tab === "resumen" ? "hidden" : "flex")}>
              <div className="hidden shrink-0 border-b border-border px-2 lg:flex">
                {tabBtn("actividad", "Actividad", tab !== "secuencia")}
                {tabBtn("secuencia", "Secuencia", tab === "secuencia")}
              </div>
              <div className="p-4 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
                {tab === "secuencia" ? (
                  detail!.outreach ? (
                    <OutreachSection
                      companyId={c.id}
                      data={detail!.outreach}
                      emails={detail!.emails}
                      canEnroll={!c.deal_id && !["cliente", "descartado"].includes(c.stage)}
                      onChanged={() => {
                        void load();
                        router.refresh();
                      }}
                    />
                  ) : (
                    <p className="text-sm text-muted-foreground">Los correos automáticos no están disponibles.</p>
                  )
                ) : (
                  <div className="flex flex-col gap-4">
                    <div className="flex flex-col gap-2">
                      <textarea
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        rows={3}
                        maxLength={4000}
                        aria-label="Nota nueva"
                        placeholder="Escribí una nota. Ej.: habló con RRHH, son 35 empleados, pidió propuesta para marzo"
                        className={areaCls}
                      />
                      <button type="button" onClick={addNote} disabled={!note.trim() || busy === "note"} className={cn(btnCls, "self-end")}>
                        {busy === "note" && <Loader2 className="size-4 animate-spin" />} Guardar nota
                      </button>
                    </div>
                    {timeline.length === 0 && <p className="text-sm text-muted-foreground">Todavía no hay actividad con esta empresa.</p>}
                    <ol className="flex flex-col">
                      {timeline.map((t) => (
                        <li key={`${t.kind}-${t.id}`} className="relative flex gap-3 pb-4 before:absolute before:top-7 before:bottom-0 before:left-3 before:w-px before:bg-border last:before:hidden">
                          <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                            {t.kind === "note" ? <StickyNote className="size-3.5" /> : t.kind === "email" ? <Mail className="size-3.5" /> : <span className="size-1.5 rounded-full bg-current" />}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className={cn("text-sm break-words whitespace-pre-wrap", t.kind === "note" && "rounded-lg bg-muted/60 p-2.5")}>{t.text}</p>
                            <p className="mt-0.5 text-xs text-muted-foreground">{[fmtDate(t.at), t.who].filter(Boolean).join(" · ")}</p>
                          </div>
                        </li>
                      ))}
                    </ol>
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="grid shrink-0 grid-cols-3 gap-2 border-t border-border bg-popover p-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] sm:hidden [&>*]:px-1">{contact}</div>
        </>
      )}
    </>
  );
}
