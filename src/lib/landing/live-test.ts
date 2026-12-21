// Traduce el informe de la prueba en vivo a filas legibles para el panel.

import type { CheckStatus } from "./checks";
import { LANDING_TOOLS, type LandingConfig, type LandingTool, type LiveTestReport } from "./config";

const TOOL_LABEL: Record<LandingTool, string> = {
  meta: "Píxel de Meta",
  ga4: "Google Analytics",
  googleAds: "Google Ads",
  gtm: "Google Tag Manager",
};

export interface LiveTestRow {
  status: CheckStatus;
  label: string;
  detail: string;
}

/** Traduce el informe de la landing a filas legibles, contra lo guardado. */
export function liveTestRows(
  config: LandingConfig,
  report: LiveTestReport,
): LiveTestRow[] {
  const rows: LiveTestRow[] = [];
  rows.push(
    report.source === 'crm'
      ? { status: 'ok', label: 'Configuración', detail: 'La web leyó la configuración de este panel.' }
      : {
          status: 'warn',
          label: 'Configuración',
          detail:
            report.source === 'cache'
              ? 'La web no pudo leer el panel y usó la última configuración que tenía guardada.'
              : 'La web no pudo leer el panel y usó la configuración de fábrica.',
        },
  );
  for (const tool of LANDING_TOOLS) {
    if (!config[tool].enabled) continue;
    const r = report.tools[tool];
    const label = TOOL_LABEL[tool];
    if (!r) {
      rows.push({ status: 'fail', label, detail: 'Está activado acá, pero la web no lo encendió.' });
    } else if (!r.loaded) {
      rows.push({
        status: 'fail',
        label,
        detail:
          'No cargó en ese navegador. Lo más común es un bloqueador de anuncios: probá en una ventana sin extensiones o desde el celular.',
      });
    } else if (!r.ready) {
      rows.push({ status: 'warn', label, detail: 'Cargó, pero no quedó activo con el ID configurado.' });
    } else {
      rows.push({
        status: 'ok',
        label,
        detail:
          tool === 'ga4' || tool === 'googleAds'
            ? 'Cargó y quedó activo. Que el ID sea el de tu cuenta se confirma en Google, viendo llegar la visita.'
            : 'Cargó y quedó activo con el ID configurado.',
      });
    }
  }
  rows.push(
    report.events.length
      ? { status: 'ok', label: 'Eventos', detail: `Se registró: ${report.events.join(', ')}.` }
      : { status: 'warn', label: 'Eventos', detail: 'La web no llegó a registrar ningún evento.' },
  );
  return rows;
}
