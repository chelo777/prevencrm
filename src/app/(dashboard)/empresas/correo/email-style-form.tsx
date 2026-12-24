"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Send } from "lucide-react";
import { toast } from "sonner";
import {
  ACCENTS,
  BODY_SIZES,
  EMAIL_FONTS,
  emailStyleError,
  FOOTER_SIZES,
  parseEmailStyle,
  type Accent,
  type EmailFont,
  type EmailSignature,
  type EmailStyle,
} from "@/lib/outreach/email-style";
import { cn } from "@/lib/utils";
import { EmailPreview, sendTestEmail } from "../email-preview";
import { btnCls, fieldCls, labelCls, primaryCls } from "../ui";

export function EmailStyleForm({
  initial,
  canEdit,
  sellerName,
  testRecipient,
  sample,
}: {
  initial: EmailStyle;
  canEdit: boolean;
  sellerName: string;
  testRecipient: string | null;
  sample: { subject: string; body: string };
}) {
  const router = useRouter();
  const [style, setStyle] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [busy, setBusy] = useState<"save" | "test" | null>(null);
  const dirty = JSON.stringify(style) !== JSON.stringify(saved);
  const sig = style.signature;
  const setSig = (p: Partial<EmailSignature>) => setStyle((s) => ({ ...s, signature: { ...s.signature, ...p } }));
  const html = style.format === "html";

  async function save() {
    const problem = emailStyleError(style);
    if (problem) {
      toast.error(problem);
      return;
    }
    setBusy("save");
    try {
      const res = await fetch("/api/outreach/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(style),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error ?? "No se pudo guardar");
        return;
      }
      setStyle(d.config);
      setSaved(d.config);
      toast.success("Diseño guardado");
      router.refresh();
    } catch {
      toast.error("No hay conexión. Probá de nuevo.");
    } finally {
      setBusy(null);
    }
  }

  async function test() {
    setBusy("test");
    const r = await sendTestEmail({ subject: sample.subject, body: sample.body, style });
    if (r.ok) toast.success(r.message);
    else toast.error(r.message);
    setBusy(null);
  }

  const card = "flex flex-col gap-4 rounded-xl border border-border bg-card p-4";

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
      <fieldset disabled={!canEdit || busy !== null} className="flex min-w-0 flex-col gap-4">
        {!canEdit && <p className="text-sm text-muted-foreground">Solo un administrador puede cambiar el diseño.</p>}
        <section className={card}>
          <h2 className="text-sm font-semibold">Formato</h2>
          <div className="grid gap-2 sm:grid-cols-2">
            {([["text", "Texto simple", "El que mejor llega a la bandeja de entrada"], ["html", "Con formato", "Fuente, firma y pie de baja más chico"]] as const).map(([k, l, d]) => (
              <button
                key={k}
                type="button"
                aria-pressed={style.format === k}
                onClick={() => setStyle({ ...style, format: k })}
                className={cn("rounded-lg border p-3 text-left", style.format === k ? "border-primary bg-primary/5" : "border-border hover:bg-muted")}
              >
                <span className="block text-sm font-medium">{l}</span>
                <span className="block text-xs text-muted-foreground">{d}</span>
              </button>
            ))}
          </div>
          {html && (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className={cn(labelCls, "sm:col-span-2")}>
                Fuente
                <select value={style.font} onChange={(e) => setStyle({ ...style, font: e.target.value as EmailFont })} className={fieldCls}>
                  {Object.entries(EMAIL_FONTS).map(([k, f]) => <option key={k} value={k}>{f.label}</option>)}
                </select>
              </label>
              <label className={labelCls}>
                Tamaño del texto
                <select value={style.size} onChange={(e) => setStyle({ ...style, size: Number(e.target.value) })} className={fieldCls}>
                  {BODY_SIZES.map((n) => <option key={n} value={n}>{n} px</option>)}
                </select>
              </label>
              <label className={labelCls}>
                Tamaño del texto de baja
                <select value={style.footerSize} onChange={(e) => setStyle({ ...style, footerSize: Number(e.target.value) })} className={fieldCls}>
                  {FOOTER_SIZES.map((n) => <option key={n} value={n}>{n} px</option>)}
                </select>
              </label>
            </div>
          )}
        </section>

        <section className={card}>
          <label className="flex min-h-11 items-center gap-2 text-sm font-semibold sm:min-h-0">
            <input type="checkbox" checked={sig.enabled} onChange={(e) => setSig({ enabled: e.target.checked })} className="size-4" />
            Agregar firma
          </label>
          {sig.enabled && (
            <>
              <p className="text-xs text-muted-foreground">Si un correo ya termina con la firma escrita a mano, se reemplaza por esta al enviarlo.</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className={labelCls}>Nombre<input value={sig.name} placeholder={sellerName} maxLength={80} onChange={(e) => setSig({ name: e.target.value })} className={fieldCls} /></label>
                <label className={labelCls}>Teléfono<input value={sig.phone} type="tel" maxLength={40} onChange={(e) => setSig({ phone: e.target.value })} className={fieldCls} /></label>
                <label className={cn(labelCls, "sm:col-span-2")}>Cargo<input value={sig.role} maxLength={120} onChange={(e) => setSig({ role: e.target.value })} className={fieldCls} /></label>
                <label className={cn(labelCls, "sm:col-span-2")}>Línea adicional (opcional)<input value={sig.extra} maxLength={120} placeholder="Ej.: Planes para empresas" onChange={(e) => setSig({ extra: e.target.value })} className={fieldCls} /></label>
                <label className={cn(labelCls, "sm:col-span-2")}>Sitio web<input value={sig.website} maxLength={300} placeholder="asesoresprevencion.com.ar" onChange={(e) => setSig({ website: e.target.value })} className={fieldCls} /></label>
                {html && (
                  <>
                    <label className={labelCls}>
                      Línea de color
                      <select value={sig.accent} onChange={(e) => setSig({ accent: e.target.value as Accent })} className={fieldCls}>
                        {Object.entries(ACCENTS).map(([k, a]) => <option key={k} value={k}>{a.label}</option>)}
                      </select>
                    </label>
                    <label className={cn(labelCls, "sm:col-span-2")}>
                      Logo (dirección https de la imagen, opcional)
                      <input value={sig.logoUrl} maxLength={300} placeholder="https://…/logo.png" onChange={(e) => setSig({ logoUrl: e.target.value })} className={fieldCls} />
                      <span>Una imagen en un primer correo aumenta el riesgo de spam. Mejor sin logo hasta que la casilla tenga unas semanas de uso.</span>
                    </label>
                  </>
                )}
              </div>
            </>
          )}
        </section>

        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={save} disabled={!dirty} className={primaryCls}>
              {busy === "save" && <Loader2 className="size-4 animate-spin" />} Guardar diseño
            </button>
            {testRecipient && (
              <button type="button" onClick={test} title={`Se envía a ${testRecipient}`} className={btnCls}>
                {busy === "test" ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />} Enviarme una prueba
              </button>
            )}
            {dirty && <span className="text-xs text-muted-foreground">Hay cambios sin guardar</span>}
          </div>
        )}
      </fieldset>

      <section className="flex min-w-0 flex-col gap-2 lg:sticky lg:top-4">
        <h2 className="text-sm font-semibold">Así lo ve la empresa</h2>
        <EmailPreview subject={sample.subject} body={sample.body} style={parseEmailStyle(style)} sellerName={sellerName} />
      </section>
    </div>
  );
}
