import { ImageResponse } from "next/og";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

const MARK = `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="180" viewBox="0 0 32 32"><defs><linearGradient id="h" x1="20" y1="0" x2="31" y2="0" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#4d74ff"/><stop offset=".45" stop-color="#9a78f5"/><stop offset="1" stop-color="#ffa938"/></linearGradient></defs><rect width="32" height="32" fill="#090d1a"/><g transform="translate(5 5) scale(.6875)"><path d="M24.6 9.8A10.5 10.5 0 1 0 24.6 22.2" stroke="#eef2ff" stroke-width="3.6" stroke-linecap="round" fill="none"/><circle cx="16" cy="16" r="3.6" fill="#eef2ff"/><path d="M21 16H30" stroke="url(#h)" stroke-width="3.6" stroke-linecap="round"/></g></svg>`;

/** Home-screen icon for iPhone and iPad: the mark on a full square, which iOS rounds itself. */
export default function AppleIcon() {
  return new ImageResponse(<img src={`data:image/svg+xml;base64,${Buffer.from(MARK).toString("base64")}`} width={180} height={180} alt="" />, size);
}
