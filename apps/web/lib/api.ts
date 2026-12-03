import { env } from "./env";

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

type Query = Record<string, string | number | boolean | undefined | (string | number)[]>;

/**
 * Where the server reaches the API. API_INTERNAL_URL lets server-side rendering use a private
 * address (same host, or an internal network) while browsers use the public one.
 */
function base(): string {
  if (typeof window === "undefined" && process.env.API_INTERNAL_URL) return process.env.API_INTERNAL_URL.replace(/\/$/, "");
  return env.apiUrl;
}

export function apiUrl(path: string, query?: Query): string {
  const u = new URL(`${base()}${path}`);
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v === undefined || v === "") continue;
    for (const item of Array.isArray(v) ? v : [v]) u.searchParams.append(k, String(item));
  }
  return u.toString();
}

/** GET against the public API. Throws ApiRequestError with the API's error code. */
export async function apiGet<T>(path: string, query?: Query, init?: RequestInit): Promise<T> {
  const res = await fetch(apiUrl(path, query), { ...init, headers: { accept: "application/json", ...init?.headers } });
  const body = (await res.json().catch(() => null)) as { error?: { code: string; message: string } } | null;
  if (!res.ok) throw new ApiRequestError(res.status, body?.error?.code ?? "HTTP_ERROR", body?.error?.message ?? `HTTP ${res.status}`);
  return body as T;
}

/** Server-side fetch with revalidation; returns null when the API is unreachable or errors. */
export async function apiGetOrNull<T>(path: string, query?: Query, revalidate = 60): Promise<T | null> {
  try {
    return await apiGet<T>(path, query, { next: { revalidate } } as RequestInit);
  } catch {
    return null;
  }
}

export type ServerResult<T> = { ok: true; data: T } | { ok: false; status: number };

/** Server-side fetch that tells "not found" (404) apart from "unreachable" (status 0). */
export async function apiGetServer<T>(path: string, query?: Query, revalidate = 15): Promise<ServerResult<T>> {
  try {
    return { ok: true, data: await apiGet<T>(path, query, { next: { revalidate } } as RequestInit) };
  } catch (e) {
    return { ok: false, status: e instanceof ApiRequestError ? e.status : 0 };
  }
}

/** Calls the signed-in part of the API with the session cookie. 401 becomes ApiRequestError("UNAUTHENTICATED"). */
export async function apiAuth<T>(method: "GET" | "POST" | "DELETE", path: string, opts: { query?: Query; body?: unknown } = {}): Promise<T> {
  const res = await fetch(apiUrl(path, opts.query), {
    method,
    credentials: "include",
    headers: { accept: "application/json", ...(opts.body !== undefined ? { "content-type": "application/json" } : {}) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const body = (await res.json().catch(() => null)) as { error?: { code: string; message: string } } | null;
  if (!res.ok) throw new ApiRequestError(res.status, body?.error?.code ?? "HTTP_ERROR", body?.error?.message ?? `HTTP ${res.status}`);
  return body as T;
}
