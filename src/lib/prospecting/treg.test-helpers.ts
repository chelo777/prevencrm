import type { TregCallOptions, TregClient, TregResult } from "./treg";

export interface RecordedCall {
  endpoint: string;
  body: Record<string, unknown>;
  opts?: TregCallOptions;
}

type Responder = (body: Record<string, unknown>) => TregResult;

/** Cliente en memoria: respuestas enlatadas por endpoint, registra cada llamada. */
export class FakeTregClient implements TregClient {
  calls: RecordedCall[] = [];
  private responders = new Map<string, Responder>();

  on(endpoint: string, responder: Responder | TregResult): this {
    this.responders.set(endpoint, typeof responder === "function" ? responder : () => responder);
    return this;
  }

  async call<T>(endpoint: string, body: Record<string, unknown>, opts?: TregCallOptions) {
    this.calls.push({ endpoint, body, opts });
    const r = this.responders.get(endpoint);
    if (!r) throw new Error(`FakeTregClient: sin respuesta para ${endpoint}`);
    return r(body) as TregResult<T>;
  }

  callsTo(endpoint: string): RecordedCall[] {
    return this.calls.filter((c) => c.endpoint === endpoint);
  }
}

export function okResult<T>(data: T, costMicro = 1000): TregResult<T> {
  return { ok: true, data, costMicro, callId: "call-test", servedBy: "fake" };
}

export function errResult(code: Extract<TregResult, { ok: false }>["code"], status = 500): TregResult {
  return { ok: false, status, code, message: code, costMicro: 0 };
}
