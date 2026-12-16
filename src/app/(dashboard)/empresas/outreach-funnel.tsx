import Link from "next/link";
import type { OutreachFunnel } from "@/lib/outreach/funnel";

// Embudo de la prospección por correo: de inscriptas a clientes, con el %
// respecto del paso anterior. Cada paso filtra la lista.
export function OutreachFunnelView({ funnel }: { funnel: OutreachFunnel }) {
  if (funnel.enrolled === 0) return null;
  const steps = [
    { label: "Inscriptas", value: funnel.enrolled, href: "/empresas?secuencia=en_curso" },
    { label: "Con correo enviado", value: funnel.emailed, href: null },
    { label: "Respondieron", value: funnel.replied, href: "/empresas?secuencia=respondio" },
    { label: "Oportunidades", value: funnel.opportunities, href: null },
    { label: "Clientes", value: funnel.clients, href: "/empresas?etapa=cliente" },
  ];
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold text-foreground">Embudo de correos</h2>
      <ol className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {steps.map((s, i) => {
          const prev = i > 0 ? steps[i - 1].value : null;
          const pct = prev ? Math.round((s.value / prev) * 100) : null;
          const body = (
            <>
              <p className="text-xs text-muted-foreground">{s.label}</p>
              <p className="text-xl font-semibold tabular-nums text-foreground">{s.value}</p>
              <p className="text-xs text-muted-foreground">{pct != null ? `${pct}% del paso anterior` : " "}</p>
            </>
          );
          return (
            <li key={s.label} className="rounded-xl border border-border bg-card p-3">
              {s.href ? (
                <Link href={s.href} className="block hover:opacity-80">
                  {body}
                </Link>
              ) : (
                body
              )}
            </li>
          );
        })}
      </ol>
      {funnel.bouncedOrUnsub > 0 && (
        <Link href="/empresas?secuencia=rebote_baja" className="text-xs text-muted-foreground underline">
          {funnel.bouncedOrUnsub} rebotaron o pidieron la baja
        </Link>
      )}
    </section>
  );
}
