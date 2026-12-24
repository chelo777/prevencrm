"use client";

import { useMemo, useState } from "react";
import type { EmailStyle } from "@/lib/outreach/email-style";
import { renderEmail } from "@/lib/outreach/render";
import { cn } from "@/lib/utils";

/**
 * Vista previa con la MISMA función que arma el envío. El iframe va con
 * sandbox vacío: sin scripts, sin navegación.
 */
export function EmailPreview({ subject, body, style, sellerName }: { subject: string; body: string; style: EmailStyle; sellerName: string }) {
  const [view, setView] = useState<"desktop" | "mobile" | "text">("desktop");
  const mail = useMemo(
    () =>
      renderEmail({
        subject,
        body,
        style,
        vars: { empresa: "Estudio Ejemplo", rubro: "Estudio contable", ciudad: "Córdoba", asesor: sellerName },
        unsubscribeUrl: "https://ejemplo.com/baja",
      }),
    [subject, body, style, sellerName],
  );
  const shown = mail.html ? view : "text";
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {mail.html && (
        <div className="inline-flex self-start rounded-lg bg-muted p-1 text-xs">
          {([["desktop", "Escritorio"], ["mobile", "Celular"], ["text", "Texto plano"]] as const).map(([k, l]) => (
            <button key={k} type="button" aria-pressed={view === k} onClick={() => setView(k)} className={cn("min-h-9 rounded-md px-3 sm:min-h-7", view === k ? "bg-card font-medium text-foreground shadow-sm" : "text-muted-foreground")}>
              {l}
            </button>
          ))}
        </div>
      )}
      <div className={cn("overflow-hidden rounded-xl border border-border bg-white text-gray-800", shown === "mobile" && "mx-auto w-full max-w-[375px]")}>
        <p className="border-b border-gray-200 px-4 py-2.5 text-sm font-medium break-words">{mail.subject || "(sin asunto)"}</p>
        {shown === "text" ? (
          <pre className="max-h-[32rem] overflow-y-auto p-4 font-sans text-sm break-words whitespace-pre-wrap">{mail.text}</pre>
        ) : (
          <iframe
            title="Vista previa del correo"
            sandbox=""
            srcDoc={`<!doctype html><meta charset="utf-8"><body style="margin:16px;font-family:Arial,sans-serif;overflow-wrap:anywhere">${mail.html}</body>`}
            className="h-[30rem] w-full"
          />
        )}
      </div>
    </div>
  );
}

/** Manda una prueba a la casilla de pruebas; devuelve el texto para avisar. */
export async function sendTestEmail(payload: { subject: string; body: string; style?: EmailStyle }): Promise<{ ok: boolean; message: string }> {
  try {
    const res = await fetch("/api/outreach/sequences/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const d = await res.json().catch(() => ({}));
    return res.ok ? { ok: true, message: `Prueba enviada a ${d.to}` } : { ok: false, message: d.error ?? "No se pudo enviar la prueba" };
  } catch {
    return { ok: false, message: "No hay conexión. Probá de nuevo." };
  }
}
