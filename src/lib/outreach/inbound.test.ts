import { describe, expect, it } from "vitest";
import { classifyInbound, findOurIds, ownReplyText, type InboundMail } from "./inbound";

const D = "prevencion-salud.com";
const ME = "empresas@prevencion-salud.com";
function mail(p: Partial<InboundMail>): InboundMail {
  return { from: "rrhh@cliente.com", subject: "Re: Cobertura", headers: {}, text: "", inReplyTo: null, references: [], raw: "", ...p };
}

describe("respuestas", () => {
  it("respuesta real enlazada por In-Reply-To", () => {
    const c = classifyInbound(mail({ text: "Hola, sí, pasame la comparación.\n\nEl lun, 14 dic escribió:\n> hola", inReplyTo: "<abc@prevencion-salud.com>" }), D, ME);
    expect(c.kind).toBe("reply");
    expect(c.referencedIds).toEqual(["abc@prevencion-salud.com"]);
  });
  it("toma ids de References e ignora los de otros dominios", () => {
    const c = classifyInbound(mail({ references: ["<x@gmail.com> <AbC@Prevencion-Salud.com>"] }), D, ME);
    expect(c.referencedIds).toEqual(["abc@prevencion-salud.com"]);
  });
  it("'baja' al principio es pedido de baja", () => {
    expect(classifyInbound(mail({ text: "Baja por favor\n\n> texto citado" }), D, ME).kind).toBe("unsubscribe");
  });
  it("'baja' solo dentro de lo citado no es baja", () => {
    expect(classifyInbound(mail({ text: "Me interesa, llamame\n> respondé baja" }), D, ME).kind).toBe("reply");
  });
  it("respuesta automática por encabezado", () => {
    expect(classifyInbound(mail({ headers: { "auto-submitted": "auto-replied" } }), D, ME).kind).toBe("auto_reply");
  });
  it("respuesta automática por asunto", () => {
    expect(classifyInbound(mail({ subject: "Respuesta automática: Cobertura" }), D, ME).kind).toBe("auto_reply");
    expect(classifyInbound(mail({ subject: "Out of Office: Cobertura" }), D, ME).kind).toBe("auto_reply");
  });
  it("correos de nuestra propia casilla se ignoran", () => {
    expect(classifyInbound(mail({ from: ME }), D, ME).kind).toBe("ignore");
  });
});

describe("rebotes", () => {
  it("DSN multipart/report con destinatario y Message-ID original", () => {
    const raw = "Content-Type: multipart/report; report-type=delivery-status\nFinal-Recipient: rfc822; info@noexiste.com\nMessage-ID: <zz9@prevencion-salud.com>";
    const c = classifyInbound(
      mail({ from: "mailer-daemon@googlemail.com", subject: "Delivery Status Notification (Failure)", headers: { "content-type": "multipart/report; report-type=delivery-status" }, raw }),
      D,
      ME,
    );
    expect(c.kind).toBe("bounce");
    expect(c.bouncedRecipient).toBe("info@noexiste.com");
    expect(c.referencedIds).toEqual(["zz9@prevencion-salud.com"]);
  });
  it("mailer-daemon sin multipart/report pero con asunto de rebote", () => {
    expect(classifyInbound(mail({ from: "MAILER-DAEMON@x.com", subject: "Undelivered Mail Returned to Sender" }), D, ME).kind).toBe("bounce");
  });
});

describe("helpers", () => {
  it("ownReplyText corta en la cita", () => {
    expect(ownReplyText("Sí, dale\nOn Mon, Dec 14 Alexis wrote:\n> hola")).toBe("Sí, dale");
  });
  it("findOurIds sin repetidos", () => {
    expect(findOurIds("<a@prevencion-salud.com> y <a@prevencion-salud.com> <b@otro.com>", D)).toEqual(["a@prevencion-salud.com"]);
  });
});
