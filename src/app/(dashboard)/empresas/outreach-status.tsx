import Link from "next/link";
import { Mail } from "lucide-react";
import { supabaseAdmin } from "@/lib/automations/admin-client";
import { outreachConfig } from "@/lib/outreach/config";
import { inSendWindow } from "@/lib/outreach/schedule";
import { sentTodayCount, todayLimit } from "@/lib/outreach/send-cycle";
import { ResumeMailboxButton } from "./resume-mailbox-button";

// Estado de los correos automáticos (solo admin): modo, enviados hoy vs.
// tope de la rampa, en curso, respuestas, pausa y última lectura.
export async function OutreachStatus({ accountId }: { accountId: string }) {
  const cfg = outreachConfig();
  if (!cfg) {
    return (
      <div className="rounded-xl border border-dashed border-border p-3 text-xs text-muted-foreground">
        Correos automáticos: falta configurar la casilla de envío (OUTREACH_SMTP_USER y OUTREACH_SMTP_APP_PASSWORD).
      </div>
    );
  }
  const admin = supabaseAdmin();
  let data: {
    sent: number;
    limit: number;
    live: number;
    replied: number;
    state: { paused_reason: string | null; last_inbox_run_at: string | null; last_inbox_error: string | null; last_send_error: string | null } | null;
  } | null = null;
  try {
    const [sent, limit, live, replied, st] = await Promise.all([
      sentTodayCount(admin, cfg.address),
      todayLimit(admin, cfg),
      admin.from("outreach_enrollments").select("id", { count: "exact", head: true }).eq("account_id", accountId).in("status", ["active", "sending"]),
      admin.from("outreach_enrollments").select("id", { count: "exact", head: true }).eq("account_id", accountId).eq("status", "replied"),
      admin
        .from("outreach_mailbox_state")
        .select("paused_reason, last_inbox_run_at, last_inbox_error, last_send_error")
        .eq("address", cfg.address)
        .maybeSingle(),
    ]);
    data = { sent, limit, live: live.count ?? 0, replied: replied.count ?? 0, state: st.data };
  } catch {
    data = null; // migración 058 sin aplicar
  }

  const lastRead = data?.state?.last_inbox_run_at
    ? new Date(data.state.last_inbox_run_at).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" })
    : null;

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border bg-card p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 font-medium">
          <Mail className="size-4 text-muted-foreground" /> Correos automáticos
          {cfg.testMode ? (
            <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-xs text-amber-700 dark:text-amber-300">
              Modo prueba: todo va a {cfg.testRecipient ?? "— (falta OUTREACH_TEST_RECIPIENT)"}
            </span>
          ) : (
            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs text-emerald-700 dark:text-emerald-300">Envío real</span>
          )}
        </p>
        <Link href="/empresas/secuencias" className="inline-flex min-h-11 items-center text-sm text-primary underline sm:min-h-0">
          Secuencias
        </Link>
      </div>
      {!data ? (
        <p className="text-xs text-muted-foreground">Falta aplicar la migración 058 en la base.</p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            Hoy: {data.sent} de {data.limit} enviados · {data.live} empresas en curso · {data.replied} respondieron
            {!cfg.testMode && !inSendWindow() ? " · fuera del horario de envío (lun–vie 9–18)" : ""}
            {lastRead ? ` · respuestas revisadas a las ${lastRead}` : " · todavía no se revisaron respuestas (¿está el cron?)"}
          </p>
          {data.state?.paused_reason && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-red-600">
              Envío pausado: {data.state.paused_reason}
              <ResumeMailboxButton />
            </div>
          )}
          {data.state?.last_inbox_error && <p className="text-xs text-red-600">No se pudo leer la casilla: {data.state.last_inbox_error}</p>}
          {data.state?.last_send_error && !data.state.paused_reason && (
            <p className="text-xs text-amber-600">Último error de envío (se reintenta solo): {data.state.last_send_error}</p>
          )}
        </>
      )}
    </div>
  );
}
