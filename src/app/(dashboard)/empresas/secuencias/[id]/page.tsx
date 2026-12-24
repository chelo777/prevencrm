import { notFound, redirect } from "next/navigation";
import { getCurrentAccount } from "@/lib/auth/account";
import { hasMinRole } from "@/lib/auth/roles";
import { outreachConfig } from "@/lib/outreach/config";
import { loadEmailStyle } from "@/lib/outreach/email-style-store";
import { DEFAULT_ENROLL_CAP, parseCondition, parseEntryFilter, STEP_COLUMNS, type SequenceInput, type SequenceStep } from "@/lib/outreach/sequence-model";
import { SEQUENCE_TEMPLATES } from "@/lib/outreach/templates";
import { SequenceEditor } from "../sequence-editor";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Editor de una secuencia. /nueva admite ?plantilla=<clave> y ?copia=<id>.
export default async function SecuenciaPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ plantilla?: string; copia?: string }>;
}) {
  const [{ id }, query, { supabase, accountId, role }] = await Promise.all([params, searchParams, getCurrentAccount()]);
  if (!hasMinRole(role, "admin")) redirect("/empresas/secuencias");

  const isNew = id === "nueva";
  const sourceId = isNew ? query.copia : id;
  let initial: SequenceInput = {
    name: "",
    description: null,
    active: true,
    trigger_type: "manual",
    entry_filter: {},
    daily_enroll_cap: DEFAULT_ENROLL_CAP,
    steps: [{ kind: "email", wait_days: 0, subject: "", body: "", config: {}, condition: null }],
  };
  let live = 0;

  if (sourceId) {
    if (!UUID.test(sourceId)) notFound();
    const [{ data }, liveRes] = await Promise.all([
      supabase
        .from("email_sequences")
        .select(`name, description, active, trigger_type, entry_filter, daily_enroll_cap, steps:sequence_steps(${STEP_COLUMNS})`)
        .eq("account_id", accountId)
        .eq("id", sourceId)
        .maybeSingle(),
      supabase.from("outreach_enrollments").select("id", { count: "exact", head: true }).eq("sequence_id", sourceId).in("status", ["active", "sending"]),
    ]);
    if (!data) notFound();
    const row = data as unknown as SequenceInput & { steps: SequenceStep[] };
    initial = {
      ...row,
      name: isNew ? `${row.name} (copia)` : row.name,
      // Una copia no arranca sola a inscribir empresas.
      active: isNew ? false : row.active,
      entry_filter: parseEntryFilter(row.entry_filter),
      steps: [...row.steps]
        .sort((a, b) => a.position - b.position)
        .map(({ kind, wait_days, subject, body, config, condition }) => ({ kind, wait_days, subject, body, config: config ?? {}, condition: parseCondition(condition) })),
    };
    if (!isNew) live = liveRes.count ?? 0;
  } else if (query.plantilla) {
    const t = SEQUENCE_TEMPLATES.find((x) => x.key === query.plantilla);
    if (t) {
      initial = {
        ...initial,
        name: t.name,
        steps: t.steps.map((s) => ({ kind: s.kind ?? "email", wait_days: s.wait_days, subject: s.subject ?? null, body: s.body ?? null, config: s.config ?? {}, condition: s.condition ?? null })),
      };
    }
  }

  const cfg = outreachConfig();
  return (
    <SequenceEditor
      key={isNew ? `nueva-${query.plantilla ?? query.copia ?? ""}` : id}
      id={isNew ? null : id}
      initial={initial}
      live={live}
      style={await loadEmailStyle(supabase, accountId)}
      sellerName={cfg?.fromName ?? "Tu nombre"}
      testMode={cfg?.testMode ?? true}
      testRecipient={cfg?.testRecipient ?? null}
    />
  );
}
