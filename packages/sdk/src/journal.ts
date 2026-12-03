import { appendFile, mkdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Hex } from "viem";

/** What a seller keeps locally for each call, so it can resolve its own calls and re-deliver them. */
export interface JournalEntry {
  channelId: string;
  commitment: Hex;
  plaintext: string;
  symbol: string;
  createdAt: string;
  callId?: string;
  txHash?: Hex;
}

export const defaultJournalDir = () => join(homedir(), ".chronoseal", "journal");

/**
 * Append-only JSON-lines file per channel, readable only by the owner. An entry is written before the
 * commit transaction is sent, so a crash never leaves a committed call without its plaintext.
 */
export class Journal {
  constructor(readonly dir: string = defaultJournalDir()) {}

  private file(channelId: bigint | string) {
    return join(this.dir, `${channelId.toString()}.jsonl`);
  }

  async append(e: JournalEntry): Promise<void> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    await appendFile(this.file(e.channelId), `${JSON.stringify(e)}\n`, { mode: 0o600 });
  }

  async entries(channelId: bigint | string): Promise<JournalEntry[]> {
    let text: string;
    try {
      text = await readFile(this.file(channelId), "utf8");
    } catch {
      return [];
    }
    const out: JournalEntry[] = [];
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      try {
        out.push(JSON.parse(line) as JournalEntry);
      } catch {
        // a torn last line after a crash is skipped
      }
    }
    return out;
  }

  /** The newest entry for a commitment, merging the later line that records its call id. */
  async byCommitment(channelId: bigint | string, commitment: Hex): Promise<JournalEntry | undefined> {
    const matches = (await this.entries(channelId)).filter((e) => e.commitment.toLowerCase() === commitment.toLowerCase());
    return matches.length ? Object.assign({}, ...matches) : undefined;
  }
}
