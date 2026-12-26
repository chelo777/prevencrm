"use client";

// Destino del correo de "olvidé mi contraseña". Solo muestra el formulario si
// se llega con un enlace de recuperación válido; si no, ofrece pedir otro.

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CheckCircle, KeyRound, Loader2, MailX } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { parseRecoveryHash } from "@/lib/auth/recovery-link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

const MIN_PASSWORD = 8;
type Status = "checking" | "ready" | "expired" | "done";

export default function ResetPasswordPage() {
  const [status, setStatus] = useState<Status>("checking");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const link = parseRecoveryHash(window.location.hash);
    void (async () => {
      if (!link.ok) return setStatus("expired");
      try {
        const { error } = await createClient().auth.setSession({
          access_token: link.accessToken,
          refresh_token: link.refreshToken,
        });
        // La sesión no queda a la vista en la barra ni en el historial.
        window.history.replaceState(null, "", window.location.pathname);
        setStatus(error ? "expired" : "ready");
      } catch {
        setStatus("expired");
      }
    })();
  }, []);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < MIN_PASSWORD) return setError(`La contraseña debe tener al menos ${MIN_PASSWORD} caracteres.`);
    if (password !== confirm) return setError("Las contraseñas no coinciden.");
    setSaving(true);
    try {
      const { error } = await createClient().auth.updateUser({ password });
      if (!error) return setStatus("done");
      setError(
        error.code === "same_password"
          ? "Elegí una contraseña distinta de la anterior."
          : error.code === "weak_password"
            ? "Esa contraseña es muy débil. Probá con una más larga."
            : "No se pudo guardar. Probá de nuevo o pedí otro enlace.",
      );
    } catch {
      setError("No hay conexión. Probá de nuevo.");
    } finally {
      setSaving(false);
    }
  };

  if (status === "checking") {
    return (
      <div className="flex min-h-screen items-center justify-center gap-2 bg-background px-4 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> Verificando el enlace…
      </div>
    );
  }

  const Icon = status === "ready" ? KeyRound : status === "done" ? CheckCircle : MailX;
  const title =
    status === "ready" ? "Elegí tu contraseña nueva" : status === "done" ? "Contraseña actualizada" : "El enlace ya no sirve";
  const desc =
    status === "ready"
      ? `Usá al menos ${MIN_PASSWORD} caracteres.`
      : status === "done"
        ? "Ya tenés la sesión iniciada."
        : "Venció o ya se usó. Pedí uno nuevo y abrí el último correo que te llegue.";

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <Card className="w-full max-w-md border-border bg-card">
        <CardHeader className="items-center text-center">
          <div className="mx-auto mb-2 flex size-12 items-center justify-center rounded-xl bg-primary/10">
            <Icon className="size-6 text-primary" />
          </div>
          <CardTitle className="text-xl text-foreground">{title}</CardTitle>
          <CardDescription className="text-muted-foreground">{desc}</CardDescription>
        </CardHeader>
        <CardContent>
          {status === "ready" && (
            <form onSubmit={onSubmit} className="flex flex-col gap-4">
              {error && (
                <div role="alert" className="rounded-lg border border-destructive/20 bg-destructive/10 px-4 py-3 text-sm text-destructive">
                  {error}
                </div>
              )}
              <div className="flex flex-col gap-2">
                <Label htmlFor="password">Contraseña nueva</Label>
                <Input id="password" type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="confirm">Repetila</Label>
                <Input id="confirm" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
              </div>
              <Button type="submit" disabled={saving} className="mt-2 h-10 w-full">
                {saving ? "Guardando…" : "Guardar contraseña"}
              </Button>
            </form>
          )}
          {status === "done" && (
            // Navegación completa: el middleware tiene que ver las cookies nuevas.
            <Button className="h-10 w-full" onClick={() => window.location.assign("/dashboard")}>
              Entrar al CRM
            </Button>
          )}
          {status === "expired" && (
            <Link href="/forgot-password">
              <Button className="h-10 w-full">Pedir un enlace nuevo</Button>
            </Link>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
