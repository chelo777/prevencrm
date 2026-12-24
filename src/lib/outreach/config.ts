// Configuración de la casilla de envío del piloto, leída de variables de
// entorno. La contraseña de aplicación de Google NUNCA va a la base.

export interface OutreachConfig {
  /** Cuenta de Gmail con la que se inicia sesión (SMTP/IMAP). */
  login: string;
  /** Remitente visible. Igual a `login` salvo que se envíe desde un alias. */
  address: string;
  appPassword: string;
  fromName: string;
  replyTo: string | null;
  testMode: boolean;
  testRecipient: string | null;
  dailyLimit: number;
  publicBaseUrl: string;
}

export const DEFAULT_DAILY_LIMIT = 40;
export const DEFAULT_FROM_NAME = "Alexis Moyano";

function bool(v: string | undefined, dflt: boolean): boolean {
  if (v == null || v.trim() === "") return dflt;
  return !/^(false|0|no|off)$/i.test(v.trim());
}

/**
 * null si falta lo mínimo (casilla + clave). El modo prueba es el default:
 * solo se manda a empresas reales con OUTREACH_TEST_MODE=false explícito.
 */
export function outreachConfig(env: NodeJS.ProcessEnv = process.env): OutreachConfig | null {
  const login = env.OUTREACH_SMTP_USER?.trim().toLowerCase();
  const appPassword = (env.OUTREACH_SMTP_APP_PASSWORD ?? "").replace(/\s+/g, "");
  if (!login || !appPassword) return null;
  // Alias de la misma cuenta (tiene que estar en "Enviar como" de Gmail; si
  // no, Gmail reescribe el remitente con la dirección de la cuenta).
  const from = env.OUTREACH_FROM_ADDRESS?.trim().toLowerCase();
  const address = from && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(from) ? from : login;
  const limit = Number.parseInt(env.OUTREACH_DAILY_LIMIT ?? "", 10);
  const base = (env.OUTREACH_PUBLIC_URL || env.NEXT_PUBLIC_SITE_URL || "https://crm.asesoresprevencion.com.ar")
    .trim()
    .replace(/\/+$/, "");
  return {
    login,
    address,
    appPassword,
    fromName: env.OUTREACH_FROM_NAME?.trim() || DEFAULT_FROM_NAME,
    replyTo: env.OUTREACH_REPLY_TO?.trim().toLowerCase() || null,
    testMode: bool(env.OUTREACH_TEST_MODE, true),
    testRecipient: env.OUTREACH_TEST_RECIPIENT?.trim().toLowerCase() || null,
    dailyLimit: Number.isFinite(limit) && limit > 0 ? Math.min(limit, 200) : DEFAULT_DAILY_LIMIT,
    publicBaseUrl: base,
  };
}
