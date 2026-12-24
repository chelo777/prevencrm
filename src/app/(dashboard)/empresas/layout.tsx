import type { ReactNode } from "react";
import { EmpresasNav } from "./empresas-nav";

export default function EmpresasLayout({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5">
      <EmpresasNav />
      {children}
    </div>
  );
}
