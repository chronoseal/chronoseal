import { cn } from "./cn";
import { formatUtc } from "./format";

export type Stage = "committed" | "sealed" | "opens" | "scored";

const STAGES: { key: Stage; glyph: string; label: string }[] = [
  { key: "committed", glyph: "■", label: "Committed" },
  { key: "sealed", glyph: "◆", label: "Sealed" },
  { key: "opens", glyph: "◇", label: "Opens" },
  { key: "scored", glyph: "●", label: "Scored" },
];

/** Committed, sealed, opens, scored: four steps on a line, with the current one in signal. */
export function CallLifecycle({ current, times = {}, className }: { current: Stage; times?: Partial<Record<Stage, string | null>>; className?: string }) {
  const at = STAGES.findIndex((s) => s.key === current);
  return (
    <ol className={cn("flex w-full items-start gap-0", className)} aria-label="Call lifecycle">
      {STAGES.map((s, i) => (
        <li key={s.key} className="flex flex-1 flex-col gap-1" aria-current={i === at ? "step" : undefined}>
          <div className="flex items-center gap-2 pr-2">
            <span
              aria-hidden
              className={cn(
                "grid h-8 min-w-8 place-items-center rounded-pill px-2 text-[12px]",
                i === at ? "bg-signal text-white shadow-[0_0_0_4px_var(--signal-soft)]" : i < at ? "bg-ink text-paper" : "border border-rule bg-paper-raised text-ink-3",
              )}
            >
              {s.glyph}
            </span>
            {i < STAGES.length - 1 ? <span aria-hidden className={cn("h-0.5 flex-1 rounded-pill", i < at ? "bg-ink" : "bg-rule")} /> : null}
          </div>
          <span className={cn("mt-1 t-label", i === at ? "text-signal-ink" : "text-ink-2")}>{s.label}</span>
          <span className="t-data-s text-ink-3">{times[s.key] ? formatUtc(times[s.key]) : ""}</span>
        </li>
      ))}
    </ol>
  );
}
