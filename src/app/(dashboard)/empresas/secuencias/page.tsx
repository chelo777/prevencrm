import Link from "next/link";
import { Plus } from "lucide-react";
import { getCurrentAccount } from "@/lib/auth/account";
import { hasMinRole } from "@/lib/auth/roles";
import { loadOutreachFunnel } from "@/lib/outreach/funnel";
import type { StepKind } from "@/lib/outreach/sequence-model";
import { SEQUENCE_TEMPLATES } from "@/lib/outreach/templates";
import { OutreachFunnelView } from "../outreach-funnel";
import { OutreachStatus } from "../outreach-status";
import { primaryCls } from "../ui";
import { SequenceList, type SequenceCard } from "./sequence-list";

export const dynamic = "force-dynamic";

interface Row {
  id: string;
  name: string;
  description: string | null;
  active: boolean;
  trigger_type: "manual" | "auto";
  steps: { position: number; kind: StepKind; wait_days: number }[];
}

// Secuencias de prospección: lista con resultados. Solo admin edita.
export default async function SecuenciasPage() {
  const { supabase, accountId, userId, role } = await getCurrentAccount();
  const isAdmin = hasMinRole(role, "admin");
  const [{ data, error }, funnel] = await Promise.all([
    supabase
      .from("email_sequences")
      .select("id, name, description, active, trigger_type, steps:sequence_steps(position, kind, wait_days)")
      .eq("account_id", accountId)
      .order("created_at", { ascending: true }),
    loadOutreachFunnel(supabase, accountId, { isAdmin, userId }),
  ]);
  // Solo números: sin traer las inscripciones.
  const cards: SequenceCard[] = await Promise.all(
    ((data ?? []) as Row[]).map(async (s) => {
      const count = () => supabase.from("outreach_enrollments").select("id", { count: "exact", head: true }).eq("sequence_id", s.id);
      const [all, live, replied] = await Promise.all([count(), count().in("status", ["active", "sending"]), count().eq("status", "replied")]);
      return {
        ...s,
        steps: [...s.steps].sort((a, b) => a.position - b.position),
        enrolled: all.count ?? 0,
        live: live.count ?? 0,
        replied: replied.count ?? 0,
      };
    }),
  );

  return (
    <div className="flex flex-col gap-5 pb-16">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-foreground">Secuencias</h1>
          <p className="text-sm text-muted-foreground">Correos, tareas y cambios de etapa que se hacen solos. Si la empresa responde, se corta.</p>
        </div>
        {isAdmin && (
          <Link href="/empresas/secuencias/nueva" className={primaryCls}>
            <Plus className="size-4" /> Nueva secuencia
          </Link>
        )}
      </div>
      {isAdmin && <OutreachStatus accountId={accountId} />}
      {error ? (
        <p className="text-sm text-muted-foreground">No se pudieron cargar las secuencias. Recargá la página.</p>
      ) : (
        <SequenceList sequences={cards} canEdit={isAdmin} />
      )}
      {isAdmin && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold">Empezar desde una plantilla</h2>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
            {SEQUENCE_TEMPLATES.map((t) => (
              <Link key={t.key} href={`/empresas/secuencias/nueva?plantilla=${t.key}`} className="rounded-xl border border-border bg-card p-3 hover:border-primary/50 hover:bg-muted/40">
                <span className="block text-sm font-medium">{t.label}</span>
                <span className="block text-xs text-muted-foreground">
                  {t.steps.filter((s) => !s.kind || s.kind === "email").length} correos{t.steps.some((s) => s.kind === "task") ? " y una llamada" : ""}
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}
      {funnel && <OutreachFunnelView funnel={funnel} />}
    </div>
  );
}
