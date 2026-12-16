"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Building2, ExternalLink, Loader2, Mail, MessageCircle, Phone, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { durablePost } from "@/lib/durable-write-client";
import { toWhatsAppNumber } from "@/lib/leads/phone";
import { safeHttpUrl } from "@/lib/prospecting/maps";
import { COMPANY_STAGES, STAGE_LABELS, type CompanyStage } from "@/lib/prospecting/stages";
import { fillTemplate, loadTemplate, mailtoHref, saveTemplate, type EmailTemplate } from "./email-template";
import { OutreachSection, type OutreachData } from "./outreach-section";

interface Detail {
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
  history: { id: string; action: string; created_at: string; user_id: string }[];
  outreach: OutreachData | null;
}

const VERIFY_LABEL: Record<string, string> = {
  valid: "verificado",
  risky: "dudoso",
  unknown: "sin verificar",
  invalid: "inválido",
};
const VERIFY_CLASS: Record<string, string> = {
  valid: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  risky: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  unknown: "bg-muted text-muted-foreground",
  invalid: "bg-red-500/15 text-red-700 dark:text-red-300 line-through",
};
const ACTION_LABEL: Record<string, string> = {
  company_stage_change: "Cambió la etapa",
  company_note: "Agregó una nota",
  company_call: "Llamó",
  company_email_draft: "Abrió un correo",
  company_whatsapp: "Escribió por WhatsApp",
  company_converted: "Convirtió en oportunidad",
  company_assigned: "Asignó la empresa",
  company_updated: "Editó datos",
  company_enrolled: "La inscribió en una secuencia",
  company_email_sent: "Se envió un correo automático",
  company_replied: "Respondió el correo",
  company_bounced: "El correo rebotó",
  company_unsubscribed: "Pidió la baja",
  company_sequence_stopped: "Detuvo la secuencia",
};

function fmtDate(iso: string | null) {
  if (!iso) return "";
  return new Date(iso).toLocaleString("es-AR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function toDateInput(iso: string | null) {
  if (!iso) return "";
  const d = new Date(new Date(iso).getTime() - 3 * 3600_000);
  return d.toISOString().slice(0, 10);
}

export function CompanyDetailSheet({
  companyId,
  onClose,
  sellerName,
  isAdmin,
  asesores,
  names,
}: {
  companyId: string | null;
  onClose: () => void;
  sellerName: string;
  isAdmin: boolean;
  asesores: { id: string; name: string }[];
  names: Record<string, string>;
}) {
  const router = useRouter();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [template, setTemplate] = useState<EmailTemplate | null>(null);
  const [editingTemplate, setEditingTemplate] = useState(false);

  const load = useCallback(async (id: string) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/prospecting/companies/${id}`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? "No se pudo abrir la empresa");
        return;
      }
      setDetail(data as Detail);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setDetail(null);
    setNote("");
    if (companyId) void load(companyId);
  }, [companyId, load]);

  useEffect(() => {
    setTemplate(loadTemplate());
  }, []);

  const c = detail?.company;
  // Defensa en profundidad: los enlaces vienen de terceros; solo http/https al renderizar.
  const websiteHref = safeHttpUrl(c?.website);
  const linkedinHref = safeHttpUrl(c?.linkedin_url);

  async function post(id: string, url: string, body: Record<string, unknown>, okMsg?: string) {
    const r = await durablePost({ id, url, body });
    if (r.ok) {
      if (okMsg) toast.success(okMsg);
      if (companyId) void load(companyId);
      router.refresh();
    } else if (!r.queued) {
      toast.error("No se pudo guardar (sin permiso)");
    }
    return r;
  }

  function touch(kind: "call" | "email_draft" | "whatsapp") {
    if (!c) return;
    void durablePost({ id: `company-touch:${c.id}:${kind}:${Date.now()}`, url: "/api/prospecting/companies/touch", body: { companyId: c.id, kind }, quiet: true }).then(() => router.refresh());
  }

  async function addNote() {
    if (!c || !note.trim()) return;
    setBusy("note");
    const r = await post(`company-note:${c.id}:${Date.now()}`, "/api/prospecting/companies/note", { companyId: c.id, body: note.trim() });
    if (r.ok || r.queued) setNote("");
    setBusy(null);
  }

  async function convert() {
    if (!c) return;
    setBusy("convert");
    try {
      const res = await fetch("/api/prospecting/companies/convert", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyId: c.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? "No se pudo convertir");
        return;
      }
      toast.success(data.created ? "Oportunidad creada en el embudo Corporativo" : "Ya era una oportunidad");
      void load(c.id);
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  const vars = c
    ? { empresa: c.name, rubro: c.category?.toLowerCase() ?? null, ciudad: c.city, asesor: sellerName }
    : {};
  const canWhatsApp = Boolean(c && c.phone_e164 && (c.whatsapp_public || c.stage === "respondio"));
  const waDigits = c?.phone_e164 ? toWhatsAppNumber(c.phone_e164.replace(/\D/g, "")) : "";
  const emailTargets = (detail?.emails ?? []).filter((e) => e.verify_status !== "invalid");

  const btn =
    "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-medium text-foreground hover:bg-muted disabled:opacity-50 sm:min-h-9";

  return (
    <Sheet open={Boolean(companyId)} onOpenChange={(v) => !v && onClose()}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2 pr-8">
            <Building2 className="size-5 shrink-0 text-muted-foreground" />
            <span className="truncate">{c?.name ?? "Empresa"}</span>
          </SheetTitle>
          <SheetDescription>
            {c ? [c.category, c.city, c.province].filter(Boolean).join(" · ") : ""}
          </SheetDescription>
        </SheetHeader>

        {loading && !c && (
          <div className="flex justify-center p-8">
            <Loader2 className="size-5 animate-spin text-muted-foreground" />
          </div>
        )}

        {c && (
          <div className="flex flex-col gap-5 px-4 pb-8">
            {/* Acciones */}
            <div className="grid grid-cols-2 gap-2">
              {c.phone_e164 ? (
                <a href={`tel:${c.phone_e164}`} onClick={() => touch("call")} className={btn}>
                  <Phone className="size-4" /> Llamar
                </a>
              ) : (
                <span className={`${btn} opacity-50`}>
                  <Phone className="size-4" /> Sin teléfono
                </span>
              )}
              {emailTargets[0] && template ? (
                <a
                  href={mailtoHref(emailTargets[0].email, fillTemplate(template.subject, vars), fillTemplate(template.body, vars))}
                  onClick={() => touch("email_draft")}
                  className={btn}
                >
                  <Mail className="size-4" /> Correo
                </a>
              ) : (
                <span className={`${btn} opacity-50`}>
                  <Mail className="size-4" /> {c.enrich_status === "pending" || c.enrich_status === "running" ? "Buscando correo…" : "Sin correo"}
                </span>
              )}
              {canWhatsApp ? (
                <a href={`https://wa.me/${waDigits}`} target="_blank" rel="noopener noreferrer" onClick={() => touch("whatsapp")} className={btn}>
                  <MessageCircle className="size-4" /> WhatsApp
                </a>
              ) : (
                <span className={`${btn} opacity-50`} title="Solo si la empresa publica su WhatsApp o ya respondió">
                  <MessageCircle className="size-4" /> WhatsApp
                </span>
              )}
              {c.deal_id ? (
                <Link href="/pipelines" className={btn}>
                  <ExternalLink className="size-4" /> Ver oportunidad
                </Link>
              ) : (
                <button type="button" onClick={convert} disabled={busy === "convert"} className={`${btn} border-primary/40`}>
                  {busy === "convert" ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
                  Convertir en oportunidad
                </button>
              )}
            </div>

            {/* Etapa y seguimiento */}
            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                Etapa
                <select
                  value={c.stage}
                  onChange={(e) => void post(`company-stage:${c.id}`, "/api/prospecting/companies/stage", { companyId: c.id, stage: e.target.value })}
                  className="min-h-11 rounded-lg border border-border bg-card px-2 text-sm text-foreground sm:min-h-9"
                >
                  {COMPANY_STAGES.map((s) => (
                    <option key={s} value={s}>{STAGE_LABELS[s]}</option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                Seguimiento
                <input
                  type="date"
                  value={toDateInput(c.next_followup_at)}
                  onChange={(e) =>
                    void post(`company-followup:${c.id}`, "/api/prospecting/companies/update", {
                      companyId: c.id,
                      followupAt: e.target.value ? `${e.target.value}T12:00:00-03:00` : null,
                    })
                  }
                  className="min-h-11 rounded-lg border border-border bg-card px-2 text-sm text-foreground sm:min-h-9"
                />
              </label>
            </div>

            {isAdmin && (
              <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                Asesor
                <select
                  value={c.assigned_agent_id ?? ""}
                  onChange={(e) =>
                    void post(`company-assign:${c.id}`, "/api/prospecting/companies/assign", {
                      companyIds: [c.id],
                      agentId: e.target.value || null,
                    }, "Asignación guardada")
                  }
                  className="min-h-11 rounded-lg border border-border bg-card px-2 text-sm text-foreground sm:min-h-9"
                >
                  <option value="">Sin asignar</option>
                  {asesores.map((a) => (
                    <option key={a.id} value={a.id}>{a.name}</option>
                  ))}
                </select>
              </label>
            )}

            {/* Datos */}
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              <dt className="text-muted-foreground">Prioridad</dt>
              <dd className="font-medium tabular-nums">{c.priority}/100</dd>
              <dt className="text-muted-foreground">Teléfono</dt>
              <dd>{c.phone_e164 ?? "—"}{c.phone_e164 && !c.phone_valid ? " (revisar)" : ""}</dd>
              <dt className="text-muted-foreground">Web</dt>
              <dd className="truncate">
                {websiteHref && c.website ? (
                  <a href={websiteHref} target="_blank" rel="noopener noreferrer" className="text-primary underline">{c.website.replace(/^https?:\/\//, "")}</a>
                ) : "—"}
              </dd>
              <dt className="text-muted-foreground">Dirección</dt>
              <dd>{c.address ?? "—"}</dd>
              <dt className="text-muted-foreground">Google</dt>
              <dd>{c.rating != null ? `${c.rating} ★ · ${c.reviews} reseñas` : `${c.reviews} reseñas`}</dd>
              <dt className="text-muted-foreground">Empleados</dt>
              <dd className="flex items-center gap-2">
                <input
                  type="number"
                  min={0}
                  defaultValue={c.employees_est ?? ""}
                  key={`${c.id}-${c.employees_est}`}
                  onBlur={(e) => {
                    const v = e.target.value.trim();
                    const n = v === "" ? null : Number.parseInt(v, 10);
                    if (n === c.employees_est || (n !== null && Number.isNaN(n))) return;
                    void post(`company-emp:${c.id}`, "/api/prospecting/companies/update", { companyId: c.id, employeesEst: n });
                  }}
                  className="min-h-9 w-24 rounded-lg border border-border bg-card px-2 text-sm"
                  aria-label="Empleados estimados"
                />
                <span className="text-xs text-muted-foreground">{c.employees_source ?? ""}</span>
              </dd>
              {linkedinHref && (
                <>
                  <dt className="text-muted-foreground">LinkedIn</dt>
                  <dd className="truncate">
                    <a href={linkedinHref} target="_blank" rel="noopener noreferrer" className="text-primary underline">ver perfil</a>
                  </dd>
                </>
              )}
              <dt className="text-muted-foreground">WhatsApp</dt>
              <dd>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={c.whatsapp_public}
                    onChange={(e) => void post(`company-wa:${c.id}`, "/api/prospecting/companies/update", { companyId: c.id, whatsappPublic: e.target.checked })}
                    className="size-4"
                  />
                  <span className="text-xs text-muted-foreground">La empresa publica este número como WhatsApp</span>
                </label>
              </dd>
            </dl>

            {/* Correos */}
            <section className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold">Correos</h3>
              {detail.emails.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {c.enrich_status === "pending" || c.enrich_status === "running" ? "Se están buscando (se completa solo en unos minutos)." : "No se encontraron correos."}
                </p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {detail.emails.map((e) => (
                    <li key={e.id} className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="break-all">{e.email}</span>
                      <span className={`rounded-full px-2 py-0.5 text-xs ${VERIFY_CLASS[e.verify_status] ?? ""}`}>
                        {VERIFY_LABEL[e.verify_status] ?? e.verify_status}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {template && (
                <div className="text-xs">
                  <button type="button" onClick={() => setEditingTemplate((v) => !v)} className="text-muted-foreground underline">
                    {editingTemplate ? "Cerrar plantilla" : "Editar plantilla del correo"}
                  </button>
                  {editingTemplate && (
                    <div className="mt-2 flex flex-col gap-2">
                      <input
                        value={template.subject}
                        onChange={(e) => setTemplate({ ...template, subject: e.target.value })}
                        className="min-h-9 rounded-lg border border-border bg-card px-2 text-sm"
                        aria-label="Asunto"
                      />
                      <textarea
                        value={template.body}
                        onChange={(e) => setTemplate({ ...template, body: e.target.value })}
                        rows={9}
                        className="rounded-lg border border-border bg-card p-2 text-sm"
                        aria-label="Cuerpo"
                      />
                      <p className="text-muted-foreground">Variables: {"{empresa} {rubro} {ciudad} {asesor}"}</p>
                      <button
                        type="button"
                        onClick={() => {
                          saveTemplate(template);
                          toast.success("Plantilla guardada en este navegador");
                          setEditingTemplate(false);
                        }}
                        className={btn}
                      >
                        Guardar plantilla
                      </button>
                    </div>
                  )}
                </div>
              )}
            </section>

            {detail.outreach && (
              <OutreachSection
                companyId={c.id}
                data={detail.outreach}
                emails={detail.emails}
                canEnroll={!c.deal_id && !["cliente", "descartado"].includes(c.stage)}
                onChanged={() => {
                  void load(c.id);
                  router.refresh();
                }}
              />
            )}

            {/* Notas */}
            <section className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold">Notas</h3>
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={3}
                maxLength={4000}
                placeholder="Ej.: habló con RRHH, son 35 empleados, pidió propuesta para marzo"
                className="rounded-lg border border-border bg-card p-2 text-sm"
              />
              <button type="button" onClick={addNote} disabled={!note.trim() || busy === "note"} className={btn}>
                Guardar nota
              </button>
              <ul className="flex flex-col gap-2">
                {detail.notes.map((n) => (
                  <li key={n.id} className="rounded-lg border border-border p-2 text-sm">
                    <p className="whitespace-pre-wrap">{n.body}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{names[n.user_id] ?? ""} · {fmtDate(n.created_at)}</p>
                  </li>
                ))}
              </ul>
            </section>

            {/* Historial */}
            {detail.history.length > 0 && (
              <section className="flex flex-col gap-1">
                <h3 className="text-sm font-semibold">Historial</h3>
                <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
                  {detail.history.map((h) => (
                    <li key={h.id}>
                      {fmtDate(h.created_at)} · {names[h.user_id] ?? "—"} · {ACTION_LABEL[h.action] ?? h.action}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
