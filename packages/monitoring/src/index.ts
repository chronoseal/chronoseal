import * as Sentry from "@sentry/node";
import { scrubEvent } from "./scrub.js";

export { REDACTED, scrubEvent, scrubText, scrubValue } from "./scrub.js";

let enabled = false;

export interface MonitoringOptions {
  service: "worker" | "api" | "web";
  dsn?: string;
  environment?: string;
  release?: string;
}

/**
 * Starts error reporting when a DSN is configured; otherwise does nothing. No tracing, no
 * profiling, no default personal data, and every event passes through scrubEvent.
 */
export function initMonitoring(o: MonitoringOptions): boolean {
  if (!o.dsn) return false;
  Sentry.init({
    dsn: o.dsn,
    environment: o.environment ?? "production",
    release: o.release,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      queues: false,
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      graphQL: { document: false, variables: false },
      stackFrameVariables: false,
    },
    tracesSampleRate: 0,
    defaultIntegrations: false,
    integrations: [Sentry.onUncaughtExceptionIntegration(), Sentry.onUnhandledRejectionIntegration(), Sentry.linkedErrorsIntegration()],
    initialScope: { tags: { service: o.service } },
    beforeSend: (event) => scrubEvent(event),
    beforeBreadcrumb: () => null,
  });
  enabled = true;
  return true;
}

/** Reports an error with a little context. A no-op when monitoring is off. */
export function captureError(e: unknown, context: Record<string, unknown> = {}): void {
  if (!enabled) return;
  Sentry.captureException(e, { extra: context });
}

/** Waits for queued reports before the process exits. */
export async function flushMonitoring(timeoutMs = 2000): Promise<void> {
  if (enabled) await Sentry.flush(timeoutMs);
}
