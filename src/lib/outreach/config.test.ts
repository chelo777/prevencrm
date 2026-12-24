import { describe, expect, it } from "vitest";
import { outreachConfig } from "./config";

const base = { OUTREACH_SMTP_USER: "Cuenta@viejo.com", OUTREACH_SMTP_APP_PASSWORD: "abcd efgh" } as unknown as NodeJS.ProcessEnv;

describe("outreachConfig", () => {
  it("sin alias, el remitente es la cuenta de inicio de sesión", () => {
    const c = outreachConfig(base)!;
    expect(c.login).toBe("cuenta@viejo.com");
    expect(c.address).toBe("cuenta@viejo.com");
    expect(c.appPassword).toBe("abcdefgh");
  });

  it("con OUTREACH_FROM_ADDRESS envía desde el alias y entra con la cuenta", () => {
    const c = outreachConfig({ ...base, OUTREACH_FROM_ADDRESS: " Empresas@Nuevo.com.ar " })!;
    expect(c.login).toBe("cuenta@viejo.com");
    expect(c.address).toBe("empresas@nuevo.com.ar");
  });

  it("ignora un alias mal escrito", () => {
    expect(outreachConfig({ ...base, OUTREACH_FROM_ADDRESS: "no-es-correo" })!.address).toBe("cuenta@viejo.com");
  });

  it("los enlaces de baja caen al dominio nuevo del CRM", () => {
    expect(outreachConfig(base)!.publicBaseUrl).toBe("https://crm.asesoresprevencion.com.ar");
    expect(outreachConfig({ ...base, OUTREACH_PUBLIC_URL: "https://x.test/" })!.publicBaseUrl).toBe("https://x.test");
  });
});
