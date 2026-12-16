// Cuándo se puede enviar: días hábiles 9–18 hora Argentina (UTC-3, sin
// horario de verano), rampa de calentamiento y espaciado aleatorio.

const AR_OFFSET_MS = 3 * 3600_000;
export const WINDOW_START_HOUR = 9;
export const WINDOW_END_HOUR = 18;
export const RAMP_START = 10;
export const RAMP_PER_DAY = 2;
/** Espaciado entre envíos en minutos (aleatorio dentro del rango). */
export const MIN_GAP_MIN = 4;
export const MAX_GAP_MIN = 11;

/** Hora y día de la semana en Argentina. */
function arParts(now: Date) {
  const ar = new Date(now.getTime() - AR_OFFSET_MS);
  return { day: ar.getUTCDay(), hour: ar.getUTCHours() };
}

/** ¿Estamos en la ventana de envío (lun–vie 9–18 AR)? */
export function inSendWindow(now: Date = new Date()): boolean {
  const { day, hour } = arParts(now);
  return day >= 1 && day <= 5 && hour >= WINDOW_START_HOUR && hour < WINDOW_END_HOUR;
}

/**
 * Tope de hoy según la rampa: arranca en RAMP_START y suma RAMP_PER_DAY por
 * día desde el primer envío real, hasta `cap`. Sin envíos reales todavía,
 * es el primer día.
 */
export function rampLimit(cap: number, firstRealSendAt: Date | null, now: Date = new Date()): number {
  const days = firstRealSendAt ? Math.max(0, Math.floor((now.getTime() - firstRealSendAt.getTime()) / 86400_000)) : 0;
  return Math.max(1, Math.min(cap, RAMP_START + RAMP_PER_DAY * days));
}

/** Próximo momento permitido tras un envío (espaciado aleatorio). */
export function nextGap(now: Date = new Date(), rand: () => number = Math.random): Date {
  const min = MIN_GAP_MIN + rand() * (MAX_GAP_MIN - MIN_GAP_MIN);
  return new Date(now.getTime() + Math.round(min * 60_000));
}

export function addDays(from: Date, days: number): Date {
  return new Date(from.getTime() + days * 86400_000);
}
