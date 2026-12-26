/**
 * Freno en memoria para tareas del cron que no hace falta correr cada 5 min.
 * Cada request a Supabase genera registros y el plan Free incluye 1 GB por
 * mes (~10.000 requests por día). Vive en el proceso: tras un despliegue la
 * tarea corre en la primera pasada, que es lo que se quiere.
 */
export function createThrottle(minutes: number) {
  let last = Number.NEGATIVE_INFINITY;
  return {
    due: (now = Date.now()) => now - last >= minutes * 60_000,
    /** Marcar solo si la tarea terminó bien: si falla, reintenta en la próxima. */
    done: (now = Date.now()) => {
      last = now;
    },
  };
}
