import { redirect } from "next/navigation";
import { applyUnsubscribe, lookupUnsubscribe } from "@/lib/outreach/unsubscribe-apply";

export const dynamic = "force-dynamic";

// Página pública de baja de los correos de prospección. Pide confirmar con
// un botón (los antivirus de correo abren los enlaces: un GET no da de baja).

function mask(email: string): string {
  const [user, domain] = email.split("@");
  if (!domain) return email;
  return `${user.slice(0, 2)}${"•".repeat(Math.max(1, user.length - 2))}@${domain}`;
}

export default async function BajaPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { token } = await params;
  const sp = await searchParams;
  const info = await lookupUnsubscribe(token);

  async function confirm() {
    "use server";
    const r = await applyUnsubscribe(token);
    redirect(`/baja/${encodeURIComponent(token)}?${r.ok ? "listo=1" : "error=1"}`);
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-muted/30 p-6">
      <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-sm">
        {!info ? (
          <>
            <h1 className="text-lg font-semibold">Enlace inválido</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              No pudimos reconocer este enlace. Si querés dejar de recibir correos, respondé al último correo con la palabra
              “baja” y no te volvemos a escribir.
            </p>
          </>
        ) : sp.listo ? (
          <>
            <h1 className="text-lg font-semibold">Listo, te dimos de baja</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              No vas a recibir más correos nuestros en {mask(info.email)}. Disculpá la molestia.
            </p>
          </>
        ) : (
          <>
            <h1 className="text-lg font-semibold">Dejar de recibir correos</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              Confirmá y no le vamos a volver a escribir a {mask(info.email)}.
            </p>
            {sp.error && <p className="mt-2 text-sm text-red-600">No se pudo completar. Probá de nuevo.</p>}
            <form action={confirm} className="mt-4">
              <button
                type="submit"
                className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:opacity-90"
              >
                Confirmar baja
              </button>
            </form>
          </>
        )}
      </div>
    </main>
  );
}
