"use client";
import { useEffect, useRef, useState } from "react";

export interface BarSeries {
  key: string;
  label: string;
  color: string;
  values: number[];
}

const H = 200;
const PAD = { t: 12, r: 8, b: 24, l: 48 };

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const m = v / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
}

/**
 * Stacked daily bars with one y-axis, a legend for two or more series, a hover tooltip
 * and a table view. Values are plain numbers; `format` controls how they read.
 */
export function BarChart({
  title,
  labels,
  series,
  format = (v) => v.toLocaleString("en-US"),
}: {
  title: string;
  labels: string[];
  series: BarSeries[];
  format?: (v: number) => string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const n = labels.length;
  const totals = labels.map((_, i) => series.reduce((s, x) => s + (x.values[i] ?? 0), 0));
  const max = niceMax(Math.max(0, ...totals));
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(640);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e!.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [table]);
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;
  const step = n ? iw / n : iw;
  const bw = Math.max(2, Math.min(24, step - 2));
  const y = (v: number) => PAD.t + ih - (v / max) * ih;
  const empty = totals.every((t) => t === 0);

  return (
    <figure className="flex flex-col gap-3">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-3">
        <span className="t-label text-ink-2">{title}</span>
        <span className="flex items-center gap-4">
          {series.length > 1
            ? series.map((s) => (
                <span key={s.key} className="flex items-center gap-1.5 t-data-s text-ink-2">
                  <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} />
                  {s.label}
                </span>
              ))
            : null}
          <button type="button" className="t-data-s text-ink-2 underline" aria-expanded={table} onClick={() => setTable((t) => !t)}>
            {table ? "Show chart" : "Show data"}
          </button>
        </span>
      </figcaption>
      {table ? (
        <div className="max-h-72 overflow-y-auto">
          <table className="w-full t-data-s">
            <thead>
              <tr className="border-b border-rule text-left">
                <th className="py-1 font-normal">Day (UTC)</th>
                {series.map((s) => (
                  <th key={s.key} className="py-1 text-right font-normal">
                    {s.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {labels.map((l, i) => (
                <tr key={l} className="border-b border-rule">
                  <td className="py-1">{l}</td>
                  {series.map((s) => (
                    <td key={s.key} className="py-1 text-right">
                      {format(s.values[i] ?? 0)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="relative" ref={box}>
          <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block max-w-full" role="img" aria-label={`${title}, ${n} days. Use Show data for the values.`} onMouseLeave={() => setHover(null)}>
            {[0, 0.5, 1].map((g) => (
              <g key={g}>
                <line x1={PAD.l} x2={W - PAD.r} y1={y(max * g)} y2={y(max * g)} stroke="var(--rule)" strokeDasharray={g === 0 ? undefined : "2 3"} />
                <text x={PAD.l - 6} y={y(max * g) + 3} textAnchor="end" fontSize="10" fill="var(--ink-2)">
                  {format(max * g)}
                </text>
              </g>
            ))}
            {n > 0 ? (
              <>
                <text x={PAD.l} y={H - 6} fontSize="10" fill="var(--ink-2)">
                  {labels[0]}
                </text>
                <text x={W - PAD.r} y={H - 6} textAnchor="end" fontSize="10" fill="var(--ink-2)">
                  {labels[n - 1]}
                </text>
              </>
            ) : null}
            {labels.map((l, i) => {
              let acc = 0;
              const x = PAD.l + i * step + (step - bw) / 2;
              return (
                <g key={l} opacity={hover === null || hover === i ? 1 : 0.45}>
                  {series.map((s, si) => {
                    const v = s.values[i] ?? 0;
                    if (v <= 0) return null;
                    const top = y(acc + v);
                    const h = Math.max(0, y(acc) - top - (si > 0 ? 2 : 0));
                    acc += v;
                    return <rect key={s.key} x={x} y={top} width={bw} height={h} rx={si === series.length - 1 || acc === totals[i] ? 2 : 0} fill={s.color} />;
                  })}
                  <rect x={PAD.l + i * step} y={PAD.t} width={step} height={ih} fill="transparent" onMouseEnter={() => setHover(i)} />
                </g>
              );
            })}
            {empty ? (
              <text x={W / 2} y={H / 2} textAnchor="middle" fontSize="12" fill="var(--ink-3)">
                Nothing yet in this range
              </text>
            ) : null}
          </svg>
          {hover !== null && !empty ? (
            <div
              className="pointer-events-none absolute top-0 rounded-md border border-rule bg-paper-raised px-3 py-2 [box-shadow:var(--shadow-2)]"
              style={{ left: `${((PAD.l + hover * step + step / 2) / W) * 100}%`, transform: hover > n / 2 ? "translateX(-105%)" : "translateX(5%)" }}
            >
              <p className="t-data-s text-ink-2">{labels[hover]}</p>
              {series.map((s) => (
                <p key={s.key} className="flex items-center gap-2 t-data-s">
                  <span aria-hidden className="inline-block h-2 w-2 rounded-sm" style={{ background: s.color }} />
                  {series.length > 1 ? `${s.label}: ` : ""}
                  {format(s.values[hover] ?? 0)}
                </p>
              ))}
            </div>
          ) : null}
        </div>
      )}
    </figure>
  );
}
