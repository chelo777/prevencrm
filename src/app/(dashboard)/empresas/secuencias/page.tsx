import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { getCurrentAccount } from "@/lib/auth/account";
import { hasMinRole } from "@/lib/auth/roles";
import { outreachConfig } from "@/lib/outreach/config";
import { TEMPLATE_VARIABLES } from "@/lib/outreach/render";
import { SEQUENCE_TEMPLATES } from "@/lib/outreach/templates";
import { SequenceEditor, type SequenceRow } from "./sequence-editor";

export const dynamic = "force-dynamic";

// Secuencias de correos de prospección (solo admin edita).
export default async function SecuenciasPage() {
  const { supabase, accountId, role } = await getCurrentAccount();
  const isAdmin = hasMinRole(role, "admin");
  const { data, error } = await supabase
    .from("email_sequences")
    .select("id, name, active, steps:sequence_steps(position, wait_days, subject, body)")
    .eq("account_id", accountId)
    .order("created_at", { ascending: true });
  const cfg = outreachConfig();

  const sequences = ((data ?? []) as SequenceRow[]).map((s) => ({
    ...s,
    steps: [...s.steps].sort((a, b) => a.position - b.position),
  }));

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 pb-16">
      <div>
        <Link href="/empresas" className="inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground hover:text-foreground sm:min-h-0">
          <ArrowLeft className="size-4" /> Empresas
        </Link>
        <h1 className="text-xl font-semibold text-foreground">Secuencias de correos</h1>
        <p className="text-sm text-muted-foreground">
          Cada secuencia son los correos que recibe una empresa, con los días de espera entre uno y otro. Si la empresa
          responde, se corta sola.
        </p>
      </div>
      {error ? (
        <p className="text-sm text-muted-foreground">
          {/relation|does not exist/i.test(error.message) ? "Falta aplicar la migración 058 en la base." : "No se pudieron cargar las secuencias."}
        </p>
      ) : (
        <SequenceEditor
          sequences={sequences}
          templates={SEQUENCE_TEMPLATES}
          variables={[...TEMPLATE_VARIABLES]}
          canEdit={isAdmin}
          testRecipient={isAdmin ? cfg?.testRecipient ?? null : null}
        />
      )}
    </div>
  );
}
