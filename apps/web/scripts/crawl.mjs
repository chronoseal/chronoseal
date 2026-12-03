// Starts the production build and checks that every public route answers 200,
// that each page has one <h1>, that unknown routes answer 404, and that every internal link
// found on those pages answers 200.
// Usage: node scripts/crawl.mjs [port]   (run `next build` first)
import { spawn } from "node:child_process";
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const port = Number(process.argv[2] ?? 3210);
const ROUTES = [
  "/",
  "/how-it-works",
  "/scoring",
  "/sell",
  "/buy",
  "/security",
  "/stats",
  "/faq",
  "/contact",
  "/legal/terms",
  "/legal/privacy",
  "/legal/risk",
  "/legal/eligibility",
  "/unavailable",
  "/channels",
  "/channels?horizon=3600&sort=revenue",
  "/channels/1",
  "/calls/1",
  "/sellers/0x00000000000000000000000000000000000000aa",
  "/app",
  "/app/inbox",
  "/app/selling",
  "/app/settings",
  "/og?title=Scoring",
  "/docs",
  "/docs/concepts/calls",
  "/api/search?query=scoring",
];
/** Every docs page, from the content folder. */
function docsRoutes(dir = "content/docs") {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...docsRoutes(p));
    else if (e.name.endsWith(".mdx")) out.push(`/docs/${relative("content/docs", p).replace(/\.mdx$/, "").replace(/(^|\/)index$/, "")}`.replace(/\/$/, ""));
  }
  return out;
}
for (const r of docsRoutes()) if (!ROUTES.includes(r)) ROUTES.push(r);

const MISSING = ["/docs/nope", "/legal/nope", "/does-not-exist", "/channels/abc", "/calls/-1", "/sellers/0x123"];

const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(port)], {
  stdio: ["ignore", "pipe", "pipe"],
  env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
});
let log = "";
server.stdout.on("data", (d) => (log += d));
server.stderr.on("data", (d) => (log += d));

const base = `http://127.0.0.1:${port}`;
let failures = 0;
let lastHtml = "";
const links = new Set();
try {
  for (let i = 0; ; i++) {
    try {
      await fetch(base);
      break;
    } catch {
      if (i > 60) throw new Error(`server did not start\n${log}`);
      await sleep(500);
    }
  }
  for (const r of ROUTES) {
    const res = await fetch(base + r);
    const type = res.headers.get("content-type") ?? "";
    let note = "";
    if (type.includes("text/html")) {
      const html = await res.text();
      lastHtml = html;
      const h1 = (html.match(/<h1[\s>]/g) ?? []).length;
      if (h1 !== 1) note = ` (${h1} h1 elements)`;
    }
    if (type.includes("text/html")) for (const m of lastHtml.matchAll(/href="(\/[^"#?]*)/g)) links.add(m[1]);
    const ok = res.status === 200 && !note;
    if (!ok) failures++;
    console.log(`${ok ? "ok  " : "FAIL"} ${res.status} ${r}${note}`);
  }
  const checked = new Set(ROUTES);
  for (const href of [...links].sort()) {
    if (checked.has(href) || href.startsWith("/_next") || href.startsWith("/og")) continue;
    checked.add(href);
    const res = await fetch(base + href);
    const ok = res.status === 200;
    if (!ok) failures++;
    console.log(`${ok ? "ok  " : "FAIL"} ${res.status} ${href} (linked)`);
  }
  for (const r of MISSING) {
    const res = await fetch(base + r);
    const ok = res.status === 404;
    if (!ok) failures++;
    console.log(`${ok ? "ok  " : "FAIL"} ${res.status} ${r} (expected 404)`);
  }
} finally {
  server.kill("SIGTERM");
}
if (failures) {
  console.error(`${failures} route check(s) failed`);
  process.exit(1);
}
