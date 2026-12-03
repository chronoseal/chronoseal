import { ChronosealError } from "./errors.js";

export interface ApiErrorBody {
  error: { code: string; message: string; details?: Record<string, unknown>; requestId?: string };
}

/** Thin JSON client for the Chronoseal API with a bearer session that renews itself once on 401. */
export class ApiClient {
  token: string | undefined;

  constructor(
    readonly baseUrl: string,
    private readonly fetchImpl: typeof fetch = globalThis.fetch,
    private readonly signIn?: () => Promise<string>,
  ) {}

  url(path: string, query?: Record<string, string | number | boolean | undefined | (string | number)[]>): string {
    const u = new URL(`${this.baseUrl.replace(/\/$/, "")}${path}`);
    for (const [k, v] of Object.entries(query ?? {})) {
      if (v === undefined) continue;
      for (const item of Array.isArray(v) ? v : [v]) u.searchParams.append(k, String(item));
    }
    return u.toString();
  }

  async request<T>(method: string, path: string, opts: { query?: Parameters<ApiClient["url"]>[1]; body?: unknown; auth?: boolean } = {}): Promise<T> {
    const send = async () => {
      const headers: Record<string, string> = { accept: "application/json" };
      if (opts.body !== undefined) headers["content-type"] = "application/json";
      if (opts.auth && this.token) headers.authorization = `Bearer ${this.token}`;
      return this.fetchImpl(this.url(path, opts.query), { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body), redirect: "manual" });
    };
    if (opts.auth && !this.token && this.signIn) this.token = await this.signIn();
    let res = await send();
    if (res.status === 401 && opts.auth && this.signIn) {
      this.token = await this.signIn();
      res = await send();
    }
    const text = await res.text();
    const json = text ? (JSON.parse(text) as unknown) : undefined;
    if (!res.ok) {
      const e = (json as ApiErrorBody | undefined)?.error;
      throw new ChronosealError("API_ERROR", e?.message ?? `HTTP ${res.status}`, { status: res.status, apiCode: e?.code, apiDetails: e?.details, requestId: e?.requestId });
    }
    return json as T;
  }

  get<T>(path: string, query?: Parameters<ApiClient["url"]>[1], auth = false) {
    return this.request<T>("GET", path, { query, auth });
  }

  post<T>(path: string, body: unknown, auth = true) {
    return this.request<T>("POST", path, { body, auth });
  }

  /** Opens a server-sent event stream (with the session) and returns the raw response. */
  async stream(path: string, signal: AbortSignal): Promise<Response> {
    if (!this.token && this.signIn) this.token = await this.signIn();
    let res = await this.fetchImpl(this.url(path), { headers: { accept: "text/event-stream", authorization: `Bearer ${this.token}` }, signal });
    if (res.status === 401 && this.signIn) {
      this.token = await this.signIn();
      res = await this.fetchImpl(this.url(path), { headers: { accept: "text/event-stream", authorization: `Bearer ${this.token}` }, signal });
    }
    if (!res.ok || !res.body) throw new ChronosealError("API_ERROR", `Stream failed with HTTP ${res.status}`, { status: res.status });
    return res;
  }
}

/** Parses a server-sent event stream into events. */
export async function* readEvents(res: Response): AsyncGenerator<{ event: string; id?: string; data: string }> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buf += decoder.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const frame = buf.slice(0, i);
      buf = buf.slice(i + 2);
      let event = "message";
      let id: string | undefined;
      const data: string[] = [];
      for (const line of frame.split("\n")) {
        if (line.startsWith(":")) continue;
        const [k, ...rest] = line.split(":");
        const v = rest.join(":").replace(/^ /, "");
        if (k === "event") event = v;
        else if (k === "id") id = v;
        else if (k === "data") data.push(v);
      }
      if (data.length) yield { event, id, data: data.join("\n") };
    }
  }
}
