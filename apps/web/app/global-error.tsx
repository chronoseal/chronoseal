"use client";
import { useEffect } from "react";
import { reportError } from "@/lib/monitoring";

export default function GlobalError({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => reportError(error, "root"), [error]);
  return (
    <html lang="en">
      <body style={{ background: "#F3F0E8", color: "#16150F", fontFamily: "system-ui, sans-serif", padding: 40 }}>
        <p style={{ fontFamily: "monospace", letterSpacing: "0.08em" }}>500</p>
        <h1 style={{ fontFamily: "Georgia, serif", fontWeight: 400 }}>Something failed on our side. Onchain data is unaffected.</h1>
        <button type="button" onClick={reset} style={{ marginTop: 24, height: 44, padding: "0 20px", background: "#16150F", color: "#F3F0E8", border: 0, borderRadius: 2 }}>
          Retry
        </button>
      </body>
    </html>
  );
}
