"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

export function ResumeMailboxButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        const res = await fetch("/api/outreach/mailbox", { method: "POST" });
        setBusy(false);
        if (res.ok) {
          toast.success("Envío reanudado");
          router.refresh();
        } else toast.error("No se pudo reanudar");
      }}
      className="min-h-11 rounded-lg border border-border px-2 text-foreground underline sm:min-h-0"
    >
      Reanudar
    </button>
  );
}
