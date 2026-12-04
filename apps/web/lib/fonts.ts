import localFont from "next/font/local";

// Geist and Geist Mono, self-hosted (SIL Open Font License); no request leaves for a font service.
export const geist = localFont({
  variable: "--font-geist",
  display: "swap",
  src: [{ path: "../node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2", style: "normal", weight: "100 900" }],
});

export const geistMono = localFont({
  variable: "--font-geist-mono",
  display: "swap",
  src: [{ path: "../node_modules/@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2", style: "normal", weight: "100 900" }],
});
