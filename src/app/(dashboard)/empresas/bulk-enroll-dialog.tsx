"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Loader2, Send } from "lucide-react";
import { toast } from "sonner";
import { btnCls } from "./ui";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const LABELS: Record<string, string> = {
  sin_correo_verificado: "sin correo verificado",
  etapa: "ya avanzadas o descartadas",
  ya_en_secuencia: "ya en una secuencia",
  ya_contactada_antes: "ya contactadas antes",
  baja: "dadas de baja",
};

// Inscribir en una secuencia todas las empresas del filtro actual que
// tengan correo verificado (tope 300 por vez, las de mayor prioridad).
export function BulkEnrollDialog({ eligible }: { eligible: number }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} disabled={eligible === 0} className={btnCls} title={eligible === 0 ? "No hay empresas con correo verificado en este filtro" : undefined}>
        <Send className="size-4" /> Enviar secuencia
      </button>
      <EnrollDialog open={open} onOpenChange={setOpen} eligible={eligible} />
    </>
  );
}

/** Con `companyIds` inscribe esas; sin él, todas las del filtro de la URL. */
export function EnrollDialog({
  open,
  onOpenChange: setOpen,
  eligible,
  companyIds,
  onDone,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  eligible: number;
  companyIds?: string[];
  onDone?: () => void;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const [seqs, setSeqs] = useState<{ id: string; name: string; active: boolean }[] | null>(null);
  const [seqId, setSeqId] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || seqs) return;
    void fetch("/api/outreach/sequences", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        const list = ((d.sequences ?? []) as { id: string; name: string; active: boolean }[]).filter((s) => s.active);
        setSeqs(list);
        setSeqId(list[0]?.id ?? "");
      })
      .catch(() => setSeqs([]));
  }, [open, seqs]);

  async function submit() {
    setBusy(true);
    try {
      const filter: Record<string, string> = {};
      params.forEach((v, k) => {
        if (k !== "pagina" && k !== "empresa") filter[k] = v;
      });
      const res = await fetch("/api/outreach/enroll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(companyIds ? { sequenceId: seqId, companyIds } : { sequenceId: seqId, filter }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error ?? "No se pudo inscribir");
        return;
      }
      const skipped = Object.entries((d.skipped ?? {}) as Record<string, number>)
        .map(([k, n]) => `${n} ${LABELS[k] ?? k}`)
        .join(", ");
      toast.success(`${d.enrolled} empresas inscriptas${skipped ? ` · se saltearon: ${skipped}` : ""}`);
      setOpen(false);
      onDone?.();
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Inscribir empresas en una secuencia</DialogTitle>
          <DialogDescription>
            {companyIds
              ? `Se inscriben las ${eligible} empresas seleccionadas que tengan correo verificado. `
              : `Se inscriben las empresas del filtro actual que tengan correo verificado (${eligible}${eligible > 300 ? ", hasta 300 por vez, las de mayor prioridad" : ""}). `}
            Se saltean las que ya están en una secuencia, ya fueron contactadas o pidieron la baja. Los correos salen de a
            poco, en horario hábil.
          </DialogDescription>
        </DialogHeader>
        {seqs === null ? (
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
        ) : seqs.length === 0 ? (
          <p className="text-sm text-muted-foreground">No hay secuencias activas. Creá una en “Secuencias”.</p>
        ) : (
          <div className="flex flex-col gap-3">
            <select value={seqId} onChange={(e) => setSeqId(e.target.value)} className="min-h-11 rounded-lg border border-border bg-card px-2 text-sm" aria-label="Secuencia">
              {seqs.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
            <button
              type="button"
              onClick={submit}
              disabled={!seqId || busy}
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
            >
              {busy && <Loader2 className="size-4 animate-spin" />} Inscribir {Math.min(eligible, 300)} empresas
            </button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
