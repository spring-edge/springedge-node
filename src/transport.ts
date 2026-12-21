/** How the SDK talks HTTP. Supply your own Transport to use another HTTP client, a proxy, or canned replies in tests. */

export interface TransportRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: Uint8Array;
  timeoutMs: number;
}
export interface TransportResponse {
  status: number;
  /** Header names in lower case. */
  headers: Record<string, string>;
  body: Uint8Array;
}
/** Sends one HTTP request. Throw on network failure or timeout. */
export type Transport = (req: TransportRequest) => Promise<TransportResponse>;

interface FetchResponse {
  status: number;
  headers: { forEach(cb: (value: string, key: string) => void): void };
  arrayBuffer(): Promise<ArrayBuffer>;
}

export const fetchTransport: Transport = async (req) => {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), req.timeoutMs);
  try {
    // Typed loosely so the library also builds where no DOM types are loaded (e.g. n8n nodes).
    const f = (globalThis as unknown as { fetch: (url: string, init: unknown) => Promise<FetchResponse> }).fetch;
    const res = await f(req.url, { method: req.method, headers: req.headers, body: req.body, signal: ctrl.signal, redirect: 'error' });
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => (headers[k.toLowerCase()] = v));
    return { status: res.status, headers, body: new Uint8Array(await res.arrayBuffer()) };
  } finally {
    clearTimeout(timer);
  }
};

export const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
