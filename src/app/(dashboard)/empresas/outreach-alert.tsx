import { supabaseAdmin } from "@/lib/automations/admin-client";
import { outreachConfig } from "@/lib/outreach/config";
import { ResumeMailboxButton } from "./resume-mailbox-button";

// Aviso sobre la lista, solo cuando hay algo que saber: envío pausado, falla
// de lectura o modo prueba. El estado completo está en Secuencias.
export async function OutreachAlert() {
  const cfg = outreachConfig();
  if (!cfg) return null;
  const { data } = await supabaseAdmin()
    .from("outreach_mailbox_state")
    .select("paused_reason, last_inbox_error")
    .eq("address", cfg.login)
    .maybeSingle();
  if (data?.paused_reason) {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">
        Envío de correos pausado: {data.paused_reason} <ResumeMailboxButton />
      </div>
    );
  }
  if (data?.last_inbox_error) {
    return <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">No se pudieron leer las respuestas: {data.last_inbox_error}</p>;
  }
  if (cfg.testMode) {
    return (
      <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-200">
        Modo prueba: los correos automáticos van a {cfg.testRecipient ?? "la casilla de pruebas"}, no a las empresas.
      </p>
    );
  }
  return null;
}
