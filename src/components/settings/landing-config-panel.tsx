'use client';

// ============================================================
// LandingConfigPanel — Configuración → Sitio web y medición
//
// Los IDs de las herramientas de medición de la landing (píxel de Meta,
// Google Analytics, Google Ads, Tag Manager) y qué eventos registrar. La
// landing lee esto al cargar: cambiar un ID no requiere tocar código.
//
// Dos pruebas, las dos sobre la configuración GUARDADA:
//   - "Comprobar ahora": el servidor verifica que la web responda y que
//     cada ID exista.
//   - "Prueba en vivo": abre la landing en una pestaña y la landing informa
//     qué cargó de verdad en ese navegador.
// ============================================================

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import {
  CheckCircle2,
  CircleSlash,
  Info,
  ExternalLink,
  Loader2,
  PlayCircle,
  Save,
  TriangleAlert,
  XCircle,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import type { CheckResult, CheckStatus } from '@/lib/landing/checks';
import {
  DEFAULT_LANDING_CONFIG,
  type LandingConfig,
  type LiveTestReport,
} from '@/lib/landing/config';
import { liveTestRows } from '@/lib/landing/live-test';
import { SettingsPanelHead } from './settings-panel-head';

interface Loaded {
  config: LandingConfig;
  saved: boolean;
  lastTest: LiveTestReport | null;
  lastTestAt: string | null;
  siteUrl: string | null;
  servesLanding: boolean;
}

const LIVE_POLL_MS = 3_000;
const LIVE_WAIT_MS = 90_000;

function fmtDateTime(iso: string): string {
  return new Date(iso).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' });
}

function StatusIcon({ status }: { status: CheckStatus }) {
  if (status === 'ok') return <CheckCircle2 className="size-4 shrink-0 text-emerald-500" />;
  if (status === 'info') return <Info className="size-4 shrink-0 text-sky-500" />;
  if (status === 'warn') return <TriangleAlert className="size-4 shrink-0 text-amber-500" />;
  if (status === 'fail') return <XCircle className="size-4 shrink-0 text-red-500" />;
  return <CircleSlash className="size-4 shrink-0 text-muted-foreground" />;
}

function ResultRow({ status, label, detail }: { status: CheckStatus; label: string; detail: string }) {
  return (
    <li className="flex items-start gap-2.5 py-2">
      <span className="mt-0.5">
        <StatusIcon status={status} />
      </span>
      <span className="min-w-0 text-sm">
        <span className="font-medium text-foreground">{label}.</span>{' '}
        <span className="text-muted-foreground">{detail}</span>
      </span>
    </li>
  );
}

function ToolCard({
  title,
  description,
  enabled,
  onToggle,
  disabled,
  children,
}: {
  title: string;
  description: ReactNode;
  enabled: boolean;
  onToggle: (v: boolean) => void;
  disabled: boolean;
  children: ReactNode;
}) {
  return (
    <Card>
      <CardContent className="space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-foreground">{title}</div>
            <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
          </div>
          <Switch
            checked={enabled}
            onCheckedChange={onToggle}
            disabled={disabled}
            aria-label={`Activar ${title}`}
          />
        </div>
        {children}
      </CardContent>
    </Card>
  );
}

function Field({
  id,
  label,
  value,
  onChange,
  placeholder,
  help,
  disabled,
  error,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  help?: ReactNode;
  disabled: boolean;
  error?: string | null;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        disabled={disabled}
        autoComplete="off"
        spellCheck={false}
        aria-invalid={error ? true : undefined}
        className="max-w-sm font-mono text-sm"
      />
      {error ? <p className="text-xs text-red-500">{error}</p> : null}
      {help && !error ? <p className="text-xs text-muted-foreground">{help}</p> : null}
    </div>
  );
}

function ToggleRow({
  label,
  detail,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  detail: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5">
      <div className="min-w-0">
        <div className="text-sm font-medium text-foreground">{label}</div>
        <p className="mt-0.5 text-xs text-muted-foreground">{detail}</p>
      </div>
      <Switch checked={checked} onCheckedChange={onChange} disabled={disabled} aria-label={label} />
    </div>
  );
}

export function LandingConfigPanel() {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState<LandingConfig>(DEFAULT_LANDING_CONFIG);
  const [saving, setSaving] = useState(false);
  const [fieldError, setFieldError] = useState<{ field: string; message: string } | null>(null);
  const [checking, setChecking] = useState(false);
  const [checks, setChecks] = useState<CheckResult[] | null>(null);
  const [liveState, setLiveState] = useState<'idle' | 'waiting' | 'timeout'>('idle');
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const fetchConfig = useCallback(async (): Promise<Loaded | null> => {
    const res = await fetch('/api/account/landing-config', { cache: 'no-store' });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(payload.error || 'No se pudo cargar la configuración');
    return payload as Loaded;
  }, []);

  useEffect(() => {
    let alive = true;
    fetchConfig()
      .then((data) => {
        if (!alive || !data) return;
        setLoaded(data);
        setDraft(data.config);
      })
      .catch((err: Error) => alive && setLoadError(err.message));
    return () => {
      alive = false;
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [fetchConfig]);

  const dirty = loaded ? JSON.stringify(draft) !== JSON.stringify(loaded.config) : false;
  // Sin fila guardada la landing usa la configuración de fábrica: hay que
  // guardar una vez para poder cambiarla y para correr la prueba en vivo.
  const canSave = !saving && (dirty || (loaded ? !loaded.saved : false));
  const err = (field: string) => (fieldError?.field === field ? fieldError.message : null);

  const patch = <K extends keyof LandingConfig>(key: K, value: Partial<LandingConfig[K]>) => {
    setDraft((d) => ({ ...d, [key]: { ...d[key], ...value } }));
    setFieldError(null);
  };

  async function save() {
    setSaving(true);
    setFieldError(null);
    try {
      const res = await fetch('/api/account/landing-config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (payload.field) setFieldError({ field: payload.field, message: payload.error });
        toast.error(payload.error || 'No se pudo guardar');
        return;
      }
      setLoaded((prev) => (prev ? { ...prev, config: payload.config, saved: true } : prev));
      setDraft(payload.config);
      setChecks(null);
      toast.success('Guardado. La web toma el cambio en un minuto, sin volver a publicarla.');
    } catch {
      toast.error('No se pudo contactar el servidor');
    } finally {
      setSaving(false);
    }
  }

  async function runChecks(): Promise<string | null> {
    setChecking(true);
    try {
      const res = await fetch('/api/account/landing-config/check', { method: 'POST' });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(payload.error || 'No se pudieron correr las pruebas');
        return null;
      }
      setChecks(payload.checks as CheckResult[]);
      return (payload.liveTestUrl as string | null) ?? null;
    } catch {
      toast.error('No se pudo contactar el servidor');
      return null;
    } finally {
      setChecking(false);
    }
  }

  async function startLiveTest() {
    // La pestaña se abre YA (dentro del clic) para que el navegador no la
    // bloquee como ventana emergente; la dirección se completa después.
    const tab = window.open('about:blank', '_blank');
    const url = await runChecks();
    if (!url) {
      tab?.close();
      toast.error('No pude armar la prueba en vivo. Guardá la configuración y probá de nuevo.');
      return;
    }
    if (tab) tab.location.href = url;
    else window.open(url, '_blank');

    const before = loaded?.lastTestAt ?? null;
    const startedAt = Date.now();
    setLiveState('waiting');
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = setInterval(async () => {
      try {
        const data = await fetchConfig();
        if (data && data.lastTestAt && data.lastTestAt !== before) {
          setLoaded((prev) => (prev ? { ...prev, lastTest: data.lastTest, lastTestAt: data.lastTestAt } : prev));
          setLiveState('idle');
          if (pollRef.current) clearInterval(pollRef.current);
          toast.success('La web informó el resultado de la prueba.');
          return;
        }
      } catch {
        // un intento fallido no corta la espera
      }
      if (Date.now() - startedAt > LIVE_WAIT_MS) {
        setLiveState('timeout');
        if (pollRef.current) clearInterval(pollRef.current);
      }
    }, LIVE_POLL_MS);
  }

  if (loadError) {
    return (
      <section className="space-y-4">
        <SettingsPanelHead title="Sitio web y medición" />
        <Card>
          <CardContent className="flex items-start gap-2.5 text-sm text-muted-foreground">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-500" />
            {loadError}
          </CardContent>
        </Card>
      </section>
    );
  }

  if (!loaded) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="size-6 animate-spin text-primary" />
      </div>
    );
  }

  const testsBlocked = dirty || !loaded.saved;

  return (
    <section className="animate-in fade-in-50 space-y-4 duration-200">
      <SettingsPanelHead
        title="Sitio web y medición"
        description={
          <>
            Qué herramientas miden las visitas y los pedidos de cotización de{' '}
            {loaded.siteUrl ? (
              <a
                href={loaded.siteUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-foreground underline-offset-2 hover:underline"
              >
                {loaded.siteUrl.replace(/^https?:\/\//, '')}
              </a>
            ) : (
              'la web'
            )}
            . La web lee esto al cargar: un cambio acá llega en un minuto, sin tocar código.
          </>
        }
        action={
          <Button onClick={save} disabled={!canSave}>
            {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
            Guardar
          </Button>
        }
      />

      {!loaded.servesLanding ? (
        <Card>
          <CardContent className="flex items-start gap-2.5 text-sm text-muted-foreground">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-500" />
            La web no está conectada a esta cuenta: lo que guardes acá no le llega.
          </CardContent>
        </Card>
      ) : null}

      {!loaded.saved ? (
        <Card>
          <CardContent className="text-sm text-muted-foreground">
            Todavía no guardaste nada: la web está usando la configuración de fábrica que ves abajo.
            Tocá <span className="font-medium text-foreground">Guardar</span> para empezar a manejarla desde acá.
          </CardContent>
        </Card>
      ) : null}

      <ToolCard
        title="Píxel de Meta"
        description="Mide las visitas y los pedidos para las campañas de Facebook e Instagram."
        enabled={draft.meta.enabled}
        onToggle={(v) => patch('meta', { enabled: v })}
        disabled={saving}
      >
        <Field
          id="lp-meta-pixel"
          label="ID del píxel (conjunto de datos)"
          value={draft.meta.pixelId}
          onChange={(v) => patch('meta', { pixelId: v.replace(/\D/g, '') })}
          placeholder="1210898697042040"
          help="Administrador de eventos de Meta → Orígenes de datos → el número debajo del nombre."
          disabled={saving}
          error={err('meta.pixelId')}
        />
        <ToggleRow
          label="Coincidencia avanzada"
          detail="Al pedir la cotización, el píxel recibe el correo y el celular cifrados para reconocer mejor a la persona. Las respuestas del formulario nunca se envían."
          checked={draft.meta.advancedMatching}
          onChange={(v) => patch('meta', { advancedMatching: v })}
          disabled={saving || !draft.meta.enabled}
        />
      </ToolCard>

      <ToolCard
        title="Google Analytics"
        description="Estadísticas de visitas: de dónde llegan, qué miran y cuántos piden cotización."
        enabled={draft.ga4.enabled}
        onToggle={(v) => patch('ga4', { enabled: v })}
        disabled={saving}
      >
        <Field
          id="lp-ga4"
          label="ID de medición"
          value={draft.ga4.measurementId}
          onChange={(v) => patch('ga4', { measurementId: v.trim().toUpperCase() })}
          placeholder="G-AB12CD34EF"
          help="Google Analytics → Administrar → Flujos de datos → tu sitio → ID de medición."
          disabled={saving}
          error={err('ga4.measurementId')}
        />
      </ToolCard>

      <ToolCard
        title="Google Ads"
        description="Cuenta como conversión cada pedido de cotización que llega desde un anuncio de Google."
        enabled={draft.googleAds.enabled}
        onToggle={(v) => patch('googleAds', { enabled: v })}
        disabled={saving}
      >
        <Field
          id="lp-ads-id"
          label="ID de conversión"
          value={draft.googleAds.conversionId}
          onChange={(v) => patch('googleAds', { conversionId: v.trim().toUpperCase() })}
          placeholder="AW-123456789"
          help="Google Ads → Objetivos → Conversiones → tu conversión → Configuración de la etiqueta."
          disabled={saving}
          error={err('googleAds.conversionId')}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            id="lp-ads-lead"
            label="Etiqueta: pedido de cotización"
            value={draft.googleAds.leadLabel}
            onChange={(v) => patch('googleAds', { leadLabel: v.trim() })}
            placeholder="AbCdEfGhIjK"
            help="Lo que va después de la barra en AW-123456789/AbCdEfGhIjK."
            disabled={saving}
            error={err('googleAds.leadLabel')}
          />
          <Field
            id="lp-ads-contact"
            label="Etiqueta: clic en WhatsApp (opcional)"
            value={draft.googleAds.contactLabel}
            onChange={(v) => patch('googleAds', { contactLabel: v.trim() })}
            placeholder="LmNoPqRsTuV"
            disabled={saving}
            error={err('googleAds.contactLabel')}
          />
        </div>
      </ToolCard>

      <ToolCard
        title="Google Tag Manager"
        description="Solo si administrás etiquetas desde un contenedor propio. Si ahí también cargás el píxel o Analytics, apagalos acá para no contar doble."
        enabled={draft.gtm.enabled}
        onToggle={(v) => patch('gtm', { enabled: v })}
        disabled={saving}
      >
        <Field
          id="lp-gtm"
          label="ID del contenedor"
          value={draft.gtm.containerId}
          onChange={(v) => patch('gtm', { containerId: v.trim().toUpperCase() })}
          placeholder="GTM-AB12CD3"
          disabled={saving}
          error={err('gtm.containerId')}
        />
      </ToolCard>

      <Card>
        <CardContent>
          <div className="text-sm font-semibold text-foreground">Qué se registra</div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Cada evento se envía a todas las herramientas activadas. La visita a la página se registra siempre.
          </p>
          <div className="mt-2 divide-y divide-border">
            <ToggleRow
              label="Pedido de cotización"
              detail="Cuando el CRM confirma que recibió el formulario completo. Es la conversión principal (Lead)."
              checked={draft.events.lead}
              onChange={(v) => patch('events', { lead: v })}
              disabled={saving}
            />
            <ToggleRow
              label="Clic en WhatsApp"
              detail="Cualquier botón o enlace de WhatsApp de la página (Contact)."
              checked={draft.events.contact}
              onChange={(v) => patch('events', { contact: v })}
              disabled={saving}
            />
            <ToggleRow
              label="Primer paso del formulario"
              detail="Dejó nombre, correo y celular pero todavía no terminó. Sirve para volver a mostrarle anuncios."
              checked={draft.events.formStep}
              onChange={(v) => patch('events', { formStep: v })}
              disabled={saving}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <div className="text-sm font-semibold text-foreground">Pruebas</div>
              <p className="mt-0.5 max-w-[60ch] text-xs text-muted-foreground">
                <span className="font-medium text-foreground">Comprobar</span> revisa desde el servidor que la web
                responda y que el píxel de Meta y el contenedor de Tag Manager existan. La{' '}
                <span className="font-medium text-foreground">prueba en vivo</span> abre la web en otra pestaña y
                muestra qué cargó de verdad en tu navegador. Esa visita de prueba no registra ningún pedido.
              </p>
            </div>
            <div className="flex shrink-0 gap-2">
              <Button variant="outline" onClick={() => void runChecks()} disabled={checking || testsBlocked}>
                {checking ? <Loader2 className="size-4 animate-spin" /> : <CheckCircle2 className="size-4" />}
                Comprobar
              </Button>
              <Button
                onClick={() => void startLiveTest()}
                disabled={checking || testsBlocked || liveState === 'waiting' || !loaded.servesLanding}
              >
                {liveState === 'waiting' ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <PlayCircle className="size-4" />
                )}
                Prueba en vivo
                <ExternalLink className="size-3.5" />
              </Button>
            </div>
          </div>

          {testsBlocked ? (
            <p className="text-xs text-muted-foreground">
              Las pruebas corren sobre lo guardado: guardá los cambios para poder probar.
            </p>
          ) : null}

          {checks ? (
            <div>
              <div className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                Comprobación del servidor
              </div>
              <ul className="mt-1 divide-y divide-border">
                {checks.map((c) => (
                  <ResultRow key={c.id} status={c.status} label={c.label} detail={c.detail} />
                ))}
              </ul>
            </div>
          ) : null}

          {liveState === 'waiting' ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Esperando a que la web informe (unos segundos)…
            </p>
          ) : null}
          {liveState === 'timeout' ? (
            <p className="flex items-start gap-2 text-sm text-muted-foreground">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-500" />
              La web no informó nada. Dejá la pestaña abierta unos segundos y probá otra vez; si sigue igual, la
              web publicada todavía no tiene esta función.
            </p>
          ) : null}

          {loaded.lastTest && loaded.lastTestAt ? (
            <div>
              <div className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                Última prueba en vivo · {fmtDateTime(loaded.lastTestAt)}
              </div>
              <ul className="mt-1 divide-y divide-border">
                {liveTestRows(loaded.config, loaded.lastTest).map((r) => (
                  <ResultRow key={r.label} status={r.status} label={r.label} detail={r.detail} />
                ))}
              </ul>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </section>
  );
}
