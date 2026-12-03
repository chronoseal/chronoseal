/**
 * Removes personal and secret data from an error report before it leaves the server. Error
 * reports carry stack traces and messages only: no request bodies, cookies, headers, IP
 * addresses or user records. Pure, so the website can use the same rules.
 */

const SECRET_WORDS = /(private[_-]?key|secret|token|password|passphrase|mnemonic|seed|authorization|cookie|ciphertext|signature|kek|pepper)/i;
const KEY_VALUE = /\b(private[_-]?key|secret|token|password|passphrase|mnemonic|seed|authorization|cookie|ciphertext|signature|kek|pepper)\b(["']?\s*[:=]\s*["']?)([^\s"',;}]+)/gi;
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]+/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const IPV4 = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const LOCAL_PATH = /(?:[A-Za-z]:\\Users\\[^\\\s]+|\/home\/[^/\s]+|\/Users\/[^/\s]+)/g;
const LONG_HEX = /\b0x[0-9a-fA-F]{64,}\b/g;

export const REDACTED = "[redacted]";

/** Scrubs one string: secret key=value pairs, bearer tokens, emails, IPs, home paths and 32-byte+ hex. */
export function scrubText(s: string): string {
  return s
    .replace(KEY_VALUE, (_m, k: string, sep: string) => `${k}${sep}${REDACTED}`)
    .replace(BEARER, `Bearer ${REDACTED}`)
    .replace(EMAIL, REDACTED)
    .replace(IPV4, REDACTED)
    .replace(LOCAL_PATH, REDACTED)
    .replace(LONG_HEX, (h) => `${h.slice(0, 10)}…`);
}

/** Recursively scrubs strings and drops values under secret-looking keys. */
export function scrubValue(v: unknown, depth = 0): unknown {
  if (depth > 8) return REDACTED;
  if (typeof v === "string") return scrubText(v);
  if (Array.isArray(v)) return v.map((x) => scrubValue(x, depth + 1));
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[k] = SECRET_WORDS.test(k) ? REDACTED : scrubValue(x, depth + 1);
    return out;
  }
  return v;
}

interface EventLike {
  message?: string;
  request?: unknown;
  user?: unknown;
  server_name?: string;
  exception?: { values?: { value?: string; stacktrace?: { frames?: { filename?: string; abs_path?: string; vars?: unknown }[] } }[] };
  extra?: Record<string, unknown>;
  contexts?: Record<string, unknown>;
  tags?: Record<string, unknown>;
  breadcrumbs?: { message?: string; data?: unknown }[];
}

/** Sentry `beforeSend`: keeps only what helps fix the bug. */
export function scrubEvent<T extends EventLike>(event: T): T {
  delete event.request;
  delete event.user;
  delete event.server_name;
  if (event.message) event.message = scrubText(event.message);
  for (const ex of event.exception?.values ?? []) {
    if (ex.value) ex.value = scrubText(ex.value);
    for (const f of ex.stacktrace?.frames ?? []) {
      if (f.filename) f.filename = scrubText(f.filename);
      if (f.abs_path) f.abs_path = scrubText(f.abs_path);
      delete f.vars;
    }
  }
  if (event.extra) event.extra = scrubValue(event.extra) as Record<string, unknown>;
  if (event.contexts) event.contexts = scrubValue(event.contexts) as Record<string, unknown>;
  if (event.tags) event.tags = scrubValue(event.tags) as Record<string, unknown>;
  if (event.breadcrumbs) {
    event.breadcrumbs = event.breadcrumbs.map((b) => ({ ...b, message: b.message ? scrubText(b.message) : b.message, data: scrubValue(b.data) }));
  }
  return event;
}
