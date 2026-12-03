"use client";
import * as Sentry from "@sentry/browser";
import { scrubEvent } from "@chronoseal/monitoring/scrub";
import { env } from "./env";

let started = false;

/**
 * Browser error reporting, only when a DSN is configured. Errors only: no tracing, no session
 * replay, no breadcrumbs, no user, cookies, headers or URL query, and every report is scrubbed.
 */
export function startBrowserMonitoring(): void {
  if (started || !env.sentryDsn || typeof window === "undefined") return;
  started = true;
  Sentry.init({
    dsn: env.sentryDsn,
    environment: env.sentryEnvironment,
    tracesSampleRate: 0,
    defaultIntegrations: false,
    integrations: [Sentry.globalHandlersIntegration(), Sentry.linkedErrorsIntegration(), Sentry.dedupeIntegration()],
    dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false },
    beforeBreadcrumb: () => null,
    beforeSend: (event) => scrubEvent(event),
  });
}

/** Reports an error caught by an error boundary. A no-op when monitoring is off. */
export function reportError(e: unknown, where: string): void {
  if (!started) return;
  Sentry.captureException(e, { tags: { where }, extra: { path: window.location.pathname } });
}
