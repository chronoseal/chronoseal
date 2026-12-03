"use client";
import { useId, useState } from "react";
import { cn } from "@chronoseal/ui";

type Cell = "full" | "none" | "fingerprint" | "sealed" | "score";

export const MOMENTS: { name: string; text: string; cells: [Cell, Cell, Cell] }[] = [
  { name: "Commit", text: "The seller locks a fingerprint of the call onchain.", cells: ["full", "none", "fingerprint"] },
  { name: "Deliver", text: "Each subscriber receives the call, encrypted to them alone.", cells: ["full", "full", "fingerprint"] },
  { name: "Sealed", text: "Until the horizon ends, the call stays private.", cells: ["full", "full", "sealed"] },
  { name: "Open", text: "At the horizon, a time-lock opens the call for everyone. Nobody can stop it.", cells: ["full", "full", "full"] },
  { name: "Score", text: "The call is scored against Chainlink's first prices after it was made and after the horizon.", cells: ["score", "score", "score"] },
];
const PARTIES = ["Seller", "Subscriber", "Everyone else"] as const;
const LABEL: Record<Cell, string> = { full: "Full call", none: "—", fingerprint: "Fingerprint only", sealed: "Sealed", score: "Score" };

function CellView({ cell, active }: { cell: Cell; active: boolean }) {
  return (
    <span
      className={cn(
        "flex h-full min-h-11 items-center px-3 t-data-s",
        cell === "sealed" || cell === "fingerprint" ? "hatch text-ink" : cell === "none" ? "text-ink-3" : "text-ink",
        !active && "opacity-40",
      )}
    >
      {LABEL[cell]}
    </span>
  );
}

/** What each party can see at each moment of a call. A keyboard-accessible scrubber moves through time. */
export function WhoSeesWhat() {
  const [m, setM] = useState(0);
  const id = useId();
  const moment = MOMENTS[m]!;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <label htmlFor={id} className="t-label text-ink-2">
          Moment {m + 1} of 5 — {moment.name}
        </label>
        <input
          id={id}
          type="range"
          min={0}
          max={4}
          step={1}
          value={m}
          onChange={(e) => setM(Number(e.target.value))}
          aria-valuetext={`${m + 1}: ${moment.name}`}
          className="w-full accent-[var(--signal)]"
        />
        <p className="t-body text-ink measure" aria-live="polite">
          {moment.text}
        </p>
      </div>
      {/* Matrix on wide screens */}
      <table className="hidden w-full border-collapse md:table">
        <caption className="sr-only">Who can see a call at each moment</caption>
        <thead>
          <tr>
            <th scope="col" className="w-40" />
            {MOMENTS.map((mo, i) => (
              <th key={mo.name} scope="col" className={cn("border-b border-rule-strong px-3 py-2 text-left t-label", i === m ? "text-signal-ink" : "text-ink-2")}>
                {i + 1} {mo.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {PARTIES.map((p, row) => (
            <tr key={p} className="border-b border-rule">
              <th scope="row" className="py-2 text-left t-body-s font-semibold">
                {p}
              </th>
              {MOMENTS.map((mo, i) => (
                <td key={mo.name} className={cn("border-l border-rule p-0", i === m && "outline outline-1 -outline-offset-1 outline-signal")}>
                  <CellView cell={mo.cells[row]!} active={i === m} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {/* Stepper on narrow screens */}
      <dl className="flex flex-col md:hidden">
        {PARTIES.map((p, row) => (
          <div key={p} className="grid grid-cols-2 border-b border-rule">
            <dt className="py-2 t-body-s font-semibold">{p}</dt>
            <dd>
              <CellView cell={moment.cells[row]!} active />
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
