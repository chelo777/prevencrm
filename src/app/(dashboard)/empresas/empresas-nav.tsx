"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const TABS = [
  { href: "/empresas", label: "Empresas" },
  { href: "/empresas/secuencias", label: "Secuencias" },
  { href: "/empresas/correo", label: "Diseño del correo" },
];

export function EmpresasNav() {
  const path = usePathname();
  return (
    <nav aria-label="Secciones de Empresas" className="-mx-4 flex overflow-x-auto overflow-y-hidden border-b border-border px-4 sm:mx-0 sm:px-0">
      {TABS.map((t) => {
        const on = t.href === "/empresas" ? path === t.href : path.startsWith(t.href);
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={on ? "page" : undefined}
            className={cn(
              "inline-flex min-h-11 shrink-0 items-center border-b-2 px-3 text-sm font-medium",
              on ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
