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
  sealed: "bg-signal-soft text-signal-ink",
  "resolved-up": "bg-positive-soft text-positive",
  "resolved-down": "bg-negative-soft text-negative",
  void: "bg-paper-sunken text-ink-3",
  unrevealed: "bg-negative-soft text-negative",
  SKILL: "bg-positive-soft text-positive",
  NO_EVIDENCE_OF_SKILL: "bg-paper-sunken text-ink-2",
  INSUFFICIENT: "bg-paper-sunken text-ink-3",
  NEGATIVE: "bg-negative-soft text-negative",
  neutral: "bg-paper-sunken text-ink-2",
  positive: "bg-positive-soft text-positive",
  caution: "bg-caution-bg text-caution",
};

/** A small mark before the text, so status never rests on colour alone. */
const marks: Partial<Record<BadgeVariant, string>> = {
  sealed: "◆",
  "resolved-up": "▲",
  "resolved-down": "▼",
  SKILL: "●",
  NEGATIVE: "●",
};

const text: Partial<Record<BadgeVariant, string>> = {
  sealed: "Sealed",
  "resolved-up": "Up",
  "resolved-down": "Down",
  void: "Void",
  unrevealed: "Unopened",
  SKILL: "Skill",
  NO_EVIDENCE_OF_SKILL: "No evidence",
  INSUFFICIENT: "Insufficient",
  NEGATIVE: "Negative",
};

export function Badge({ variant, children, className }: { variant: BadgeVariant; children?: React.ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex h-6 items-center gap-1.5 rounded-pill px-2.5 text-[12.5px] font-medium leading-none whitespace-nowrap", styles[variant], className)}>
      {marks[variant] ? (
        <span aria-hidden className="text-[9px]">
          {`${marks[variant]} `}
        </span>
      ) : null}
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
