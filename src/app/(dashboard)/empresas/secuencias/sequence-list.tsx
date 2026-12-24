"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Copy, Flag, ListTodo, Mail, Pencil } from "lucide-react";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import type { StepKind } from "@/lib/outreach/sequence-model";
import { btnCls } from "../ui";

export interface SequenceCard {
  id: string;
  name: string;
  description: string | null;
  active: boolean;
  trigger_type: "manual" | "auto";
  steps: { position: number; kind: StepKind; wait_days: number }[];
  enrolled: number;
  live: number;
  replied: number;
}

const ICON = { email: Mail, task: ListTodo, set_stage: Flag };
const KIND = { email: "Correo", task: "Tarea", set_stage: "Cambio de etapa" };

export function SequenceList({ sequences, canEdit }: { sequences: SequenceCard[]; canEdit: boolean }) {
  const router = useRouter();
  const [state, setState] = useState<Record<string, boolean>>({});

  async function toggle(id: string, active: boolean) {
    setState((s) => ({ ...s, [id]: active }));
    const fail = (msg: string) => {
      setState((s) => ({ ...s, [id]: !active }));
      toast.error(msg);
    };
    try {
      const res = await fetch("/api/outreach/sequences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, active }),
      });
      if (!res.ok) return fail("No se pudo cambiar");
      toast.success(active ? "Secuencia activada" : "Secuencia pausada: no sale ningún correo hasta que la actives");
      router.refresh();
    } catch {
      fail("No hay conexión. Probá de nuevo.");
    }
  }

  if (sequences.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
        Todavía no hay secuencias.{canEdit ? " Creá una nueva o empezá desde una plantilla." : ""}
      </p>
    );
  }
  return (
    <ul className="grid gap-3 lg:grid-cols-2">
      {sequences.map((s) => {
        const active = state[s.id] ?? s.active;
        return (
          <li key={s.id} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-medium break-words">{s.name}</p>
                <p className="text-xs text-muted-foreground">
                  {s.trigger_type === "auto" ? "Suma empresas sola" : "Se inscribe a mano"}
                  {active ? "" : " · Pausada"}
                </p>
              </div>
              {canEdit && <Switch checked={active} onCheckedChange={(v) => void toggle(s.id, v)} aria-label={`Activar ${s.name}`} />}
            </div>
            {s.description && <p className="text-sm text-muted-foreground">{s.description}</p>}
            <ol className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              {s.steps.map((x, i) => {
                const Icon = ICON[x.kind];
                return (
                  <li key={x.position} className="inline-flex items-center gap-1.5">
                    {i > 0 && <span className="tabular-nums">{x.wait_days > 0 ? `+${x.wait_days} d` : "→"}</span>}
                    <span className="inline-flex size-7 items-center justify-center rounded-lg bg-muted text-foreground" title={KIND[x.kind]}>
                      <Icon className="size-3.5" />
                    </span>
                  </li>
                );
              })}
            </ol>
            <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
              <p className="text-xs text-muted-foreground tabular-nums">
                {s.enrolled} inscriptas · {s.live} en curso · {s.replied} respondieron
                {s.enrolled > 0 ? ` (${Math.round((s.replied / s.enrolled) * 100)} %)` : ""}
              </p>
              {canEdit && (
                <span className="flex gap-2">
                  <Link href={`/empresas/secuencias/nueva?copia=${s.id}`} className={btnCls}><Copy className="size-4" /> Duplicar</Link>
                  <Link href={`/empresas/secuencias/${s.id}`} className={btnCls}><Pencil className="size-4" /> Editar</Link>
                </span>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
