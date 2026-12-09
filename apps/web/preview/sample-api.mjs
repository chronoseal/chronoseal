// The sample data from sample-data.mjs served as a small HTTP API, for the Codespaces preview (see
// README); the real site never reads it. Run: node apps/web/preview/sample-api.mjs  (serves http://localhost:4000/v1)
import http from "node:http";
import { respond } from "./sample-data.mjs";

http
  .createServer((req, res) => {
    const u = new URL(req.url, "http://localhost");
    const origin = req.headers.origin;
    if (origin) {
      res.setHeader("access-control-allow-origin", origin);
      res.setHeader("access-control-allow-credentials", "true");
      res.setHeader("vary", "origin");
    }
    if (req.method === "OPTIONS") {
      res.setHeader("access-control-allow-headers", "content-type");
      res.setHeader("access-control-allow-methods", "GET,POST,DELETE");
      return res.end();
    }
    if (u.pathname === "/v1/stream/public") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      res.write(":ok\n\n");
      const t = setInterval(() => res.write(":\n\n"), 15000);
      return req.on("close", () => clearInterval(t));
    }
    const { status, body } = respond(u.pathname, u.searchParams);
    res.statusCode = status;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(body));
  })
  .listen(Number(process.env.PORT ?? 4000), () => console.log("Sample API on http://localhost:4000/v1 (Ctrl+C to stop)"));
