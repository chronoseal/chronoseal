import "server-only";
import { captureError, initMonitoring } from "@chronoseal/monitoring";

export function startServerMonitoring(): void {
  initMonitoring({ service: "web", dsn: process.env.SENTRY_DSN, environment: process.env.SENTRY_ENVIRONMENT, release: process.env.RELEASE });
}

export function reportServerError(err: unknown, context: Record<string, unknown>): void {
  captureError(err, context);
}
