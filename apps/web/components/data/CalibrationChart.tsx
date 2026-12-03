"use client";
import { useState } from "react";
import { formatPercent } from "@chronoseal/ui";

export interface CalibrationBin {
  bin: number;
  n: number;
  meanP: number;
  freqUp: number;
}

const W = 320;
const P = 32;
const L = 52;

/** Stated probability against how often the price went up. Points on the diagonal are well calibrated. */
export function CalibrationChart({ bins, title = "Calibration" }: { bins: CalibrationBin[]; title?: string }) {
  const [table, setTable] = useState(false);
  const used = bins.filter((b) => b.n > 0);
  const maxN = Math.max(1, ...used.map((b) => b.n));
  const x = (v: number) => L + v * (W - L - P);
  const y = (v: number) => W - P - v * (W - 2 * P);
  const summary = used.length
    ? used.map((b) => `${formatPercent(b.meanP)} stated, ${formatPercent(b.freqUp)} up over ${b.n} calls`).join("; ")
    : "No resolved calls yet";
  return (
    <figure className="flex flex-col gap-3">
      <figcaption className="flex items-baseline justify-between">
        <span className="t-label text-ink-2">{title}</span>
        <button type="button" className="t-data-s text-ink-2 underline" onClick={() => setTable((t) => !t)} aria-expanded={table}>
          {table ? "Show chart" : "Show data"}
        </button>
      </figcaption>
      {table ? (
        <table className="w-full t-data-s">
          <thead>
            <tr className="border-b border-rule-strong text-left">
              <th className="py-1 font-normal">Stated</th>
              <th className="py-1 text-right font-normal">Went up</th>
              <th className="py-1 text-right font-normal">Calls</th>
            </tr>
          </thead>
          <tbody>
            {used.map((b) => (
              <tr key={b.bin} className="border-b border-rule">
                <td className="py-1">{formatPercent(b.meanP)}</td>
                <td className="py-1 text-right">{formatPercent(b.freqUp)}</td>
                <td className="py-1 text-right">{b.n}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <svg viewBox={`0 0 ${W} ${W}`} className="w-full max-w-[360px]" role="img" aria-label={`${title}: ${summary}`}>
          <rect x={L} y={P} width={W - L - P} height={W - 2 * P} fill="none" stroke="var(--rule)" />
          {[0.25, 0.5, 0.75].map((g) => (
            <g key={g}>
              <line x1={x(g)} x2={x(g)} y1={P} y2={W - P} stroke="var(--rule)" strokeDasharray="2 3" />
              <line y1={y(g)} y2={y(g)} x1={L} x2={W - P} stroke="var(--rule)" strokeDasharray="2 3" />
            </g>
          ))}
          <line x1={x(0)} y1={y(0)} x2={x(1)} y2={y(1)} stroke="var(--ink-3)" />
          {[0, 0.5, 1].map((t) => (
            <g key={t} className="t-data-s" fill="var(--ink-2)" fontSize="10">
              <text x={x(t)} y={W - P + 14} textAnchor="middle">{`${t * 100}%`}</text>
              <text x={L - 6} y={y(t) + 3} textAnchor="end">{`${t * 100}%`}</text>
            </g>
          ))}
          <text x={(L + W - P) / 2} y={W - 4} textAnchor="middle" fontSize="10" fill="var(--ink-2)">
            Stated chance of up
          </text>
          <text x={10} y={W / 2} textAnchor="middle" fontSize="10" fill="var(--ink-2)" transform={`rotate(-90 10 ${W / 2})`}>
            Went up
          </text>
          {used.map((b) => (
            <circle key={b.bin} cx={x(b.meanP)} cy={y(b.freqUp)} r={3 + 6 * Math.sqrt(b.n / maxN)} fill="var(--chart-1)" fillOpacity={0.85} stroke="var(--paper)" />
          ))}
          {used.length === 0 ? (
            <text x={W / 2} y={W / 2} textAnchor="middle" fontSize="12" fill="var(--ink-3)">
              No resolved calls yet
            </text>
          ) : null}
        </svg>
      )}
    </figure>
  );
}
