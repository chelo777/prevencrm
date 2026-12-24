import { getCurrentAccount } from "@/lib/auth/account";
import { hasMinRole } from "@/lib/auth/roles";
import { outreachConfig } from "@/lib/outreach/config";
import { loadEmailStyle } from "@/lib/outreach/email-style-store";
import { SEQUENCE_TEMPLATES } from "@/lib/outreach/templates";
import { EmailStyleForm } from "./email-style-form";

export const dynamic = "force-dynamic";

// Diseño de los correos automáticos: fuente, firma y pie de baja.
export default async function CorreoPage() {
  const { supabase, accountId, role } = await getCurrentAccount();
  const canEdit = hasMinRole(role, "admin");
  const style = await loadEmailStyle(supabase, accountId);
  const cfg = outreachConfig();
  return (
    <div className="flex flex-col gap-5 pb-16">
      <div>
        <h1 className="text-xl font-semibold text-foreground">Diseño del correo</h1>
        <p className="text-sm text-muted-foreground">Se aplica a todos los correos de todas las secuencias, desde el próximo envío.</p>
      </div>
      <EmailStyleForm
        initial={style}
        canEdit={canEdit}
        sellerName={cfg?.fromName ?? "Tu nombre"}
        testRecipient={canEdit ? (cfg?.testRecipient ?? null) : null}
        sample={SEQUENCE_TEMPLATES[0].steps[0]}
      />
    </div>
  );
}
