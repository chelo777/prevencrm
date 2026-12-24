import type { SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_EMAIL_STYLE, parseEmailStyle, type EmailStyle } from "./email-style";

/** Diseño de la cuenta. Si no se puede leer, texto plano: nunca frena un envío. */
export async function loadEmailStyle(client: SupabaseClient, accountId: string): Promise<EmailStyle> {
  const { data, error } = await client.from("outreach_email_settings").select("config").eq("account_id", accountId).maybeSingle();
  if (error) {
    console.error("[outreach] diseño del correo:", error.message);
    return DEFAULT_EMAIL_STYLE;
  }
  return parseEmailStyle(data?.config);
}
