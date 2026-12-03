import { loadConfig } from "./config.js";
import { initMonitoring } from "./monitoring.js";
import { buildWorker, runWorker } from "./worker.js";

const cfg = loadConfig();
initMonitoring({ service: "worker", dsn: cfg.SENTRY_DSN, environment: cfg.SENTRY_ENVIRONMENT, release: process.env.RELEASE });
const parts = await buildWorker(cfg);
await runWorker(parts, cfg);
