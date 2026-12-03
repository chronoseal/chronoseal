import { cn } from "./cn";

export type BadgeVariant =
  | "sealed"
  | "resolved-up"
  | "resolved-down"
  | "void"
  | "unrevealed"
  | "SKILL"
  | "NO_EVIDENCE_OF_SKILL"
  | "INSUFFICIENT"
  | "NEGATIVE"
  | "neutral"
  | "positive"
  | "caution";

const styles: Record<BadgeVariant, string> = {
  sealed: "border-signal text-signal-ink hatch",
  "resolved-up": "border-ink text-ink",
  "resolved-down": "border-ink text-ink",
  void: "border-ink-3 text-ink-3",
  unrevealed: "border-negative text-negative",
  SKILL: "border-positive text-positive",
  NO_EVIDENCE_OF_SKILL: "border-ink-2 text-ink-2",
  INSUFFICIENT: "border-ink-3 text-ink-3",
  NEGATIVE: "border-negative text-negative",
  neutral: "border-ink-2 text-ink-2",
  positive: "border-positive text-positive",
  caution: "border-caution text-caution",
};

const text: Partial<Record<BadgeVariant, string>> = {
  sealed: "Sealed",
  "resolved-up": "▲ Up",
  "resolved-down": "▼ Down",
  void: "Void",
  unrevealed: "Unopened",
  SKILL: "Skill",
  NO_EVIDENCE_OF_SKILL: "No evidence",
  INSUFFICIENT: "Insufficient",
  NEGATIVE: "Negative",
};

export function Badge({ variant, children, className }: { variant: BadgeVariant; children?: React.ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex h-[22px] items-center rounded-pill border px-2.5 t-label", styles[variant], className)}>
      {children ?? text[variant] ?? variant}
    </span>
  );
}

/** Badge for a call status (and outcome when resolved). */
export function CallStatusBadge({ status, outcome }: { status: string; outcome?: "UP" | "DOWN" | null }) {
  if (status === "COMMITTED") return <Badge variant="sealed" />;
  if (status === "VOID") return <Badge variant="void" />;
  if (status === "UNREVEALED") return <Badge variant="unrevealed" />;
  return <Badge variant={outcome === "DOWN" ? "resolved-down" : "resolved-up"} />;
}
