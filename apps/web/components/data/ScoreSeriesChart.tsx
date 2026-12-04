"use client";
import { useEffect, useRef, useState } from "react";
import { formatScore } from "@chronoseal/ui";
import type { ScorePoint } from "@/lib/types";

const H = 220;
const PAD = { t: 12, r: 12, b: 24, l: 48 };

/** Running mean score after each scored call, with its 95% interval as a band and zero as the coin-flip line. */
export function ScoreSeriesChart({ points }: { points: ScorePoint[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(640);
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e!.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [table]);

  const vals = points.flatMap((p) => [p.meanScore, p.ciLow ?? p.meanScore, p.ciHigh ?? p.meanScore]);
  const lim = Math.max(5, ...vals.map((v) => Math.abs(v)));
  const top = Math.ceil(lim / 5) * 5;
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;
  const n = points.length;
  const x = (i: number) => PAD.l + (n <= 1 ? iw / 2 : (i / (n - 1)) * iw);
  const y = (v: number) => PAD.t + ((top - v) / (2 * top)) * ih;
  const line = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.meanScore).toFixed(1)}`).join("");
  const banded = points.map((p, i) => ({ i, lo: p.ciLow, hi: p.ciHigh })).filter((p) => p.lo !== null && p.hi !== null);
  const band = banded.length
    ? `M${banded.map((p) => `${x(p.i).toFixed(1)},${y(p.hi!).toFixed(1)}`).join("L")}L${[...banded]
        .reverse()
        .map((p) => `${x(p.i).toFixed(1)},${y(p.lo!).toFixed(1)}`)
        .join("L")}Z`
    : "";
  const last = points[n - 1];

  return (
    <figure className="flex flex-col gap-3">
      <figcaption className="flex items-baseline justify-between gap-3">
        <span className="t-label text-ink-2">Mean score over time</span>
        <button type="button" className="t-data-s text-ink-2 underline" aria-expanded={table} onClick={() => setTable((t) => !t)}>
          {table ? "Show chart" : "Show data"}
        </button>
      </figcaption>
      {n === 0 ? (
        <p className="t-body-s text-ink-3">No scored calls yet.</p>
      ) : table ? (
        <div className="max-h-72 overflow-y-auto">
          <table className="w-full t-data-s">
            <thead>
              <tr className="border-b border-rule text-left">
                <th className="py-1 font-normal">Scored calls</th>
                <th className="py-1 text-right font-normal">Mean score</th>
                <th className="py-1 text-right font-normal">95% interval</th>
              </tr>
            </thead>
            <tbody>
              {points.map((p) => (
                <tr key={p.resolvedCount} className="border-b border-rule">
                  <td className="py-1">{p.resolvedCount}</td>
                  <td className="py-1 text-right">{formatScore(p.meanScore)}</td>
                  <td className="py-1 text-right">{p.ciLow === null ? "—" : `${formatScore(p.ciLow)} to ${formatScore(p.ciHigh)}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div ref={box} className="relative">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            width={W}
            height={H}
            className="block max-w-full"
            role="img"
            aria-label={`Mean score after ${last!.resolvedCount} scored calls: ${formatScore(last!.meanScore)}. Use Show data for every point.`}
            onMouseLeave={() => setHover(null)}
            onMouseMove={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              const px = ((e.clientX - r.left) / r.width) * W;
              setHover(n <= 1 ? 0 : Math.max(0, Math.min(n - 1, Math.round(((px - PAD.l) / iw) * (n - 1)))));
            }}
          >
            {[top, top / 2, 0, -top / 2, -top].map((v) => (
              <g key={v}>
                <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} stroke={v === 0 ? "var(--chart-ref)" : "var(--rule)"} strokeDasharray={v === 0 ? undefined : "2 3"} />
                <text x={PAD.l - 6} y={y(v) + 3} textAnchor="end" fontSize="10" fill="var(--ink-2)">
                  {formatScore(v)}
                </text>
              </g>
            ))}
            <text x={W - PAD.r} y={y(0) - 4} textAnchor="end" fontSize="10" fill="var(--ink-3)">
              coin flip
            </text>
            {band ? <path d={band} fill="var(--chart-band)" /> : null}
            <path d={line} fill="none" stroke="var(--chart-1)" strokeWidth={2} strokeLinejoin="round" />
            <text x={PAD.l} y={H - 6} fontSize="10" fill="var(--ink-2)">
              1 call
            </text>
            <text x={W - PAD.r} y={H - 6} textAnchor="end" fontSize="10" fill="var(--ink-2)">
              {last!.resolvedCount} calls
            </text>
            {hover !== null ? (
              <g>
                <line x1={x(hover)} x2={x(hover)} y1={PAD.t} y2={PAD.t + ih} stroke="var(--ink-3)" />
                <circle cx={x(hover)} cy={y(points[hover]!.meanScore)} r={4} fill="var(--chart-1)" stroke="var(--paper)" strokeWidth={2} />
              </g>
            ) : null}
          </svg>
          {hover !== null ? (
            <div
              className="pointer-events-none absolute top-0 rounded-md border border-rule bg-paper-raised px-3 py-2 [box-shadow:var(--shadow-2)]"
              style={{ left: `${(x(hover) / W) * 100}%`, transform: hover > n / 2 ? "translateX(-105%)" : "translateX(5%)" }}
            >
              <p className="t-data-s text-ink-2">After {points[hover]!.resolvedCount} calls</p>
              <p className="t-data-s">Mean {formatScore(points[hover]!.meanScore)}</p>
              {points[hover]!.ciLow !== null ? (
                <p className="t-data-s text-ink-2">
                  95%: {formatScore(points[hover]!.ciLow)} to {formatScore(points[hover]!.ciHigh)}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
    </figure>
  );
}
