import { loadConfig } from "./config.js";
import { buildWorker, runWorker } from "./worker.js";

const cfg = loadConfig();
const parts = await buildWorker(cfg);
await runWorker(parts, cfg);
