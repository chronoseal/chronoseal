import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";

export const runtime = "nodejs";

const font = (file: string) => readFile(join(process.cwd(), "node_modules", file));

/** Open Graph image: the page title set in the design system, on paper with the signal mark. */
export async function GET(req: Request) {
  const title = (new URL(req.url).searchParams.get("title") ?? "Chronoseal").slice(0, 120);
  const [serif, mono] = await Promise.all([
    font("@fontsource/newsreader/files/newsreader-latin-400-normal.woff"),
    font("@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff"),
  ]);
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", background: "#F3F0E8", color: "#16150F", padding: 72 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14, fontFamily: "Mono", fontSize: 22, letterSpacing: 2 }}>
          <div style={{ width: 14, height: 14, background: "#E04E1B" }} />
          CHRONOSEAL · ROBINHOOD CHAIN
        </div>
        <div style={{ fontFamily: "Serif", fontSize: title.length > 48 ? 64 : 84, lineHeight: 1.05, letterSpacing: -2, maxWidth: 1000 }}>{title}</div>
        <div style={{ height: 1, background: "#16150F", width: "100%" }} />
      </div>
    ),
    {
      width: 1200,
      height: 630,
      fonts: [
        { name: "Serif", data: serif, weight: 400, style: "normal" },
        { name: "Mono", data: mono, weight: 500, style: "normal" },
      ],
    },
  );
}
