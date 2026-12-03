import type { Instrumentation } from "next";

/** Server-side error reporting for the website, when SENTRY_DSN is set. Node runtime only. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startServerMonitoring } = await import("./lib/monitoring-server");
    startServerMonitoring();
  }
}

/** Reports render and route errors with the route pattern only: no URL values, headers or cookies. */
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { reportServerError } = await import("./lib/monitoring-server");
    reportServerError(err, { route: context.routePath, routeType: context.routeType, method: request.method });
  }
};
