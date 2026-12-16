"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

// Búsqueda "rubro + zona" en Google Maps vía treg (porta el modal de
// búsqueda de prospector-crm). Cada búsqueda trae hasta ~20 empresas y
// cuesta centavos de dólar; el resultado se muestra con su costo.

const EXAMPLES = ["estudios contables", "constructoras", "logística", "colegios privados", "concesionarias"];

export function SearchDialog() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [rubro, setRubro] = useState("");
  const [zona, setZona] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!rubro.trim() || !zona.trim()) return;
    setBusy(true);
    try {
      const res = await fetch("/api/prospecting/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rubro, zona }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? "No se pudo buscar");
        return;
      }
      toast.success(`${data.inserted} empresas nuevas`, {
        description: `Encontradas: ${data.found} · repetidas: ${data.duplicates} · costo US$ ${Number(data.costUsd).toFixed(4)}. Los correos y datos se completan solos en unos minutos.`,
      });
      setOpen(false);
      setRubro("");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  const inputClass =
    "min-h-11 w-full rounded-lg border border-border bg-card px-3 text-sm text-foreground sm:min-h-10";

  return (
    <>
      <Button onClick={() => setOpen(true)} className="min-h-11 gap-2 sm:min-h-9">
        <Search className="size-4" />
        Buscar empresas
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <form onSubmit={submit} className="flex flex-col gap-4">
            <DialogHeader>
              <DialogTitle>Buscar empresas</DialogTitle>
              <DialogDescription>
                Busca en Google Maps por rubro y zona. Las repetidas no se vuelven a cargar.
              </DialogDescription>
            </DialogHeader>
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium text-foreground">Rubro</span>
              <input
                value={rubro}
                onChange={(e) => setRubro(e.target.value)}
                maxLength={80}
                placeholder="estudios contables"
                className={inputClass}
                autoFocus
              />
              <span className="flex flex-wrap gap-1 pt-1">
                {EXAMPLES.map((x) => (
                  <button
                    key={x}
                    type="button"
                    onClick={() => setRubro(x)}
                    className="rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground hover:bg-muted"
                  >
                    {x}
                  </button>
                ))}
              </span>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium text-foreground">Zona</span>
              <input
                value={zona}
                onChange={(e) => setZona(e.target.value)}
                maxLength={80}
                placeholder="Nueva Córdoba, Córdoba"
                className={inputClass}
              />
            </label>
            <DialogFooter>
              <Button type="submit" disabled={busy || !rubro.trim() || !zona.trim()} className="min-h-11 gap-2 sm:min-h-9">
                {busy && <Loader2 className="size-4 animate-spin" />}
                Buscar
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
