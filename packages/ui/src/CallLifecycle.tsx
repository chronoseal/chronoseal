import { cn } from "./cn";
import { formatUtc } from "./format";

export type Stage = "committed" | "sealed" | "opens" | "scored";

const STAGES: { key: Stage; glyph: string; label: string }[] = [
  { key: "committed", glyph: "■", label: "Committed" },
  { key: "sealed", glyph: "▨▨▨", label: "Sealed" },
  { key: "opens", glyph: "◇", label: "Opens" },
  { key: "scored", glyph: "●", label: "Scored" },
];

/** ■ committed ── ▨▨▨ sealed ▨▨▨ ── ◇ opens ── ● scored, with the current stage in signal. */
export function CallLifecycle({ current, times = {}, className }: { current: Stage; times?: Partial<Record<Stage, string | null>>; className?: string }) {
  const at = STAGES.findIndex((s) => s.key === current);
  return (
    <ol className={cn("flex w-full items-start gap-0", className)} aria-label="Call lifecycle">
      {STAGES.map((s, i) => (
        <li key={s.key} className="flex flex-1 flex-col gap-1" aria-current={i === at ? "step" : undefined}>
          <div className="flex items-center gap-2">
            <span aria-hidden className={cn("t-data", i === at ? "text-signal" : i < at ? "text-ink" : "text-ink-3")}>
              {s.glyph}
            </span>
            {i < STAGES.length - 1 ? <span aria-hidden className={cn("h-px flex-1", i < at ? "bg-ink" : "bg-rule")} /> : null}
          </div>
          <span className={cn("t-label", i === at ? "text-signal-ink" : "text-ink-2")}>{s.label}</span>
          <span className="t-data-s text-ink-3">{times[s.key] ? formatUtc(times[s.key]) : ""}</span>
        </li>
      ))}
    </ol>
  );
}
