"use client";
import { useEffect, useState } from "react";
import { cn } from "./cn";
import { formatCountdown } from "./format";

/** Ticks every second; shows "Opening…" once the time has come. */
export function Countdown({ to, className, doneLabel = "Opening…" }: { to: string | Date; className?: string; doneLabel?: string }) {
  const target = typeof to === "string" ? Date.parse(to) : to.getTime();
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  if (now === null) return <span className={cn("t-data", className)}>--:--:--</span>;
  const left = target - now;
  return (
    <time dateTime={new Date(target).toISOString()} className={cn("t-data", className)}>
      {left <= 0 ? doneLabel : formatCountdown(left)}
    </time>
  );
}
