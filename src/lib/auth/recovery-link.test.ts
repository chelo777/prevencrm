import { describe, expect, it } from "vitest";
import { parseRecoveryHash } from "./recovery-link";

describe("parseRecoveryHash", () => {
  it("lee la sesión de un enlace de recuperación", () => {
    expect(parseRecoveryHash("#access_token=a&refresh_token=r&type=recovery")).toEqual({
      ok: true, accessToken: "a", refreshToken: "r",
    });
  });
  it("rechaza vencidos, otros tipos, incompletos y visitas sin enlace", () => {
    for (const h of [
      "",
      "#error=access_denied&error_code=otp_expired",
      "#access_token=a&refresh_token=r&type=magiclink",
      "#access_token=a&type=recovery",
    ]) expect(parseRecoveryHash(h)).toEqual({ ok: false });
  });
});
