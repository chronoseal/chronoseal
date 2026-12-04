import { useId } from "react";

/** A small single-series trend: a 2px line over a faint fill, no axes. */
export function Sparkline({ values, label, className, tone = "signal" }: { values: number[]; label: string; className?: string; tone?: "signal" | "night" }) {
  const id = useId().replace(/:/g, "");
  const w = 120;
  const h = 36;
  if (values.length < 2) return <svg width={w} height={h} className={className} aria-hidden />;
  const max = Math.max(...values);
  const min = Math.min(...values, 0);
  const span = max - min || 1;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * (w - 4) + 2, h - 3 - ((v - min) / span) * (h - 8)] as const);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join("");
  const area = `${line}L${pts[pts.length - 1]![0].toFixed(1)} ${h}L${pts[0]![0].toFixed(1)} ${h}Z`;
  const stroke = tone === "night" ? "#8aa2ff" : "var(--signal)";
  const last = pts[pts.length - 1]!;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width={w} height={h} className={className} role="img" aria-label={label}>
      <title>{label}</title>
      <defs>
        <linearGradient id={`s${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={stroke} stopOpacity=".22" />
          <stop offset="1" stopColor={stroke} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#s${id})`} />
      <path d={line} fill="none" stroke={stroke} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={last[0]} cy={last[1]} r="3" fill={stroke} stroke={tone === "night" ? "#090d1a" : "var(--paper-raised)"} strokeWidth="2" />
    </svg>
  );
}
