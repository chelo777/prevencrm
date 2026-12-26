// El enlace del correo de "olvidé mi contraseña" vuelve a /reset-password con
// la sesión en el fragmento (#access_token=…). Se usa el flujo implícito y no
// PKCE porque PKCE exige abrir el enlace en el mismo navegador que lo pidió, y
// desde la app de Gmail en el celular eso no se cumple.

export type RecoveryLink =
  | { ok: true; accessToken: string; refreshToken: string }
  | { ok: false };

export function parseRecoveryHash(hash: string): RecoveryLink {
  const p = new URLSearchParams(hash.replace(/^#/, ""));
  const accessToken = p.get("access_token");
  const refreshToken = p.get("refresh_token");
  if (p.get("error") || p.get("error_code")) return { ok: false };
  if (p.get("type") !== "recovery" || !accessToken || !refreshToken) return { ok: false };
  return { ok: true, accessToken, refreshToken };
}
