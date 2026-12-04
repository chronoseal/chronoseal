import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";

export const runtime = "nodejs";

const font = (file: string) => readFile(join(process.cwd(), "node_modules", file));

/** Open Graph image: the page title on the night band, above the horizon line, with the mark. */
export async function GET(req: Request) {
  const title = (new URL(req.url).searchParams.get("title") ?? "Chronoseal").slice(0, 120);
  const [regular, semibold] = await Promise.all([font("@fontsource/geist/files/geist-latin-400-normal.woff"), font("@fontsource/geist/files/geist-latin-600-normal.woff")]);
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          background: "#090d1a",
          backgroundImage: "radial-gradient(ellipse 70% 55% at 50% 100%, rgba(138,99,242,0.35), rgba(47,91,255,0.12) 45%, rgba(9,13,26,0) 75%)",
          color: "#eef2ff",
          padding: 72,
          fontFamily: "Geist",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 16, fontSize: 30, fontWeight: 600, letterSpacing: -1 }}>
          <svg width="44" height="44" viewBox="0 0 32 32" fill="none">
            <defs>
              <linearGradient id="h" x1="20" y1="0" x2="31" y2="0" gradientUnits="userSpaceOnUse">
                <stop offset="0" stopColor="#4d74ff" />
                <stop offset=".45" stopColor="#9a78f5" />
                <stop offset="1" stopColor="#ffa938" />
              </linearGradient>
            </defs>
            <path d="M24.6 9.8A10.5 10.5 0 1 0 24.6 22.2" stroke="#eef2ff" strokeWidth="3.6" strokeLinecap="round" />
            <circle cx="16" cy="16" r="3.6" fill="#eef2ff" />
            <path d="M21 16H30" stroke="url(#h)" strokeWidth="3.6" strokeLinecap="round" />
          </svg>
          Chronoseal
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 40 }}>
          <div style={{ fontSize: title.length > 48 ? 64 : 84, fontWeight: 600, lineHeight: 1.04, letterSpacing: -3, maxWidth: 1000 }}>{title}</div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 24, color: "#9aa3bf" }}>
            <span>Sealed trading calls, scored onchain</span>
            <span>Robinhood Chain</span>
          </div>
          <div style={{ height: 2, width: "100%", backgroundImage: "linear-gradient(90deg, rgba(47,91,255,0), #2f5bff 22%, #8a63f2 50%, #ff9f1c 78%, rgba(255,159,28,0))" }} />
        </div>
      </div>
    ),
    {
      width: 1200,
      height: 630,
      fonts: [
        { name: "Geist", data: regular, weight: 400, style: "normal" },
        { name: "Geist", data: semibold, weight: 600, style: "normal" },
      ],
    },
  );
}
