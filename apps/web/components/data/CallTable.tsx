import Link from "next/link";
import { CallStatusBadge, Countdown, Table, THead, TH, TR, TD, formatScore, formatUtc, scorePoints, shortHash } from "@chronoseal/ui";
import type { Call } from "@/lib/types";

/** Calls as a ledger: sealed rows count down, opened rows show the call and its score. */
export function CallTable({ calls, caption }: { calls: Call[]; caption: string }) {
  return (
    <Table caption={caption}>
      <THead>
        <TR>
          <TH>Call</TH>
          <TH>Committed</TH>
          <TH>Status</TH>
          <TH>Asset</TH>
          <TH numeric>Chance up</TH>
          <TH numeric>Score</TH>
        </TR>
      </THead>
      <tbody>
        {calls.map((c) => (
          <TR key={c.callId} interactive>
            <TD label="Call">
              <Link href={`/calls/${c.callId}`} className="t-data">
                #{c.callId}
              </Link>
              <span className="ml-2 t-data-s text-ink-3">{shortHash(c.commitment)}</span>
            </TD>
            <TD label="Committed" className="t-data-s">
              {formatUtc(c.committedAt)}
            </TD>
            <TD label="Status">
              <CallStatusBadge status={c.status} outcome={c.revealed?.outcome} />
            </TD>
            <TD label="Asset" className="t-data">
              {c.status === "COMMITTED" ? (
                <span className="t-data-s text-ink-3">
                  opens in <Countdown to={c.opensAt} />
                </span>
              ) : (
                (c.revealed?.symbol ?? (c.revealed ? shortHash(c.revealed.assetId) : "—"))
              )}
            </TD>
            <TD numeric label="Chance up">
              {c.revealed ? `${(c.revealed.probUp * 100).toFixed(0)}%` : "—"}
            </TD>
            <TD numeric label="Score" className={c.score !== null && c.score > 0 ? "text-positive" : c.score !== null && c.score < 0 ? "text-negative" : undefined}>
              {c.score === null ? "—" : formatScore(scorePoints(c.score))}
            </TD>
          </TR>
        ))}
      </tbody>
    </Table>
  );
}
