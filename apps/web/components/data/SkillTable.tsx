import { brierBps2, scoreFromBrier } from "@chronoseal/core";
import { formatBrier, formatScoreUnits } from "@chronoseal/ui";

const ROWS: { p: number; up: boolean }[] = [
  { p: 5000, up: true },
  { p: 7000, up: true },
  { p: 7000, up: false },
  { p: 9000, up: true },
  { p: 9000, up: false },
  { p: 9900, up: false },
];

/** Worked examples of the scoring rule, computed with the same code the contracts mirror. */
export function SkillTable() {
  return (
    <table className="w-full border-collapse">
      <caption className="sr-only">Brier score and Chronoseal score for example calls</caption>
      <thead>
        <tr className="border-b border-rule-strong text-left">
          <th scope="col" className="py-2 t-label font-normal text-ink-2">Call</th>
          <th scope="col" className="py-2 t-label font-normal text-ink-2">Price went</th>
          <th scope="col" className="py-2 text-right t-label font-normal text-ink-2">Brier</th>
          <th scope="col" className="py-2 text-right t-label font-normal text-ink-2">Score</th>
        </tr>
      </thead>
      <tbody>
        {ROWS.map((r) => {
          const b = brierBps2(r.p, r.up);
          const s = scoreFromBrier(b);
          return (
            <tr key={`${r.p}-${r.up}`} className="border-b border-rule">
              <td className="py-2 t-data">{r.p / 100}% up</td>
              <td className="py-2 t-data">{r.up ? "▲ Up" : "▼ Down"}</td>
              <td className="py-2 text-right t-data">{formatBrier(Number(b) / 1e8)}</td>
              <td className={`py-2 text-right t-data ${s > 0n ? "text-positive" : s < 0n ? "text-negative" : ""}`}>{formatScoreUnits(s)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
