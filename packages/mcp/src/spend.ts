import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

/**
 * Daily USDG spending limit for subscribe calls, kept in a file so restarting the server does not
 * reset it. Days are UTC. A subscribe reserves its maximum price before sending and records the
 * actual price afterwards, so concurrent calls can never go over the limit together.
 */
export class SpendLedger {
  private reserved = 0n;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    readonly file: string,
    readonly limitRaw: bigint,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private day(): string {
    return this.now().toISOString().slice(0, 10);
  }

  private async load(): Promise<bigint> {
    try {
      const v = JSON.parse(await readFile(this.file, "utf8")) as { day?: string; spentRaw?: string };
      return v.day === this.day() && /^\d+$/.test(v.spentRaw ?? "") ? BigInt(v.spentRaw!) : 0n;
    } catch {
      return 0n;
    }
  }

  private async save(spent: bigint): Promise<void> {
    await mkdir(dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.tmp`;
    await writeFile(tmp, JSON.stringify({ day: this.day(), spentRaw: spent.toString() }), { mode: 0o600 });
    await rename(tmp, this.file);
  }

  private serial<T>(f: () => Promise<T>): Promise<T> {
    const run = this.queue.then(f, f);
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Spent today plus what is reserved by subscribes still in flight. */
  async used(): Promise<bigint> {
    return this.serial(async () => (await this.load()) + this.reserved);
  }

  /** Throws a LimitError when `amount` would take today's total over the limit. */
  async reserve(amount: bigint): Promise<void> {
    await this.serial(async () => {
      const used = (await this.load()) + this.reserved;
      if (used + amount > this.limitRaw) throw new LimitError(used, this.limitRaw);
      this.reserved += amount;
    });
  }

  async settle(reservedAmount: bigint, actualSpent: bigint): Promise<void> {
    await this.serial(async () => {
      this.reserved -= reservedAmount;
      if (actualSpent > 0n) await this.save((await this.load()) + actualSpent);
    });
  }
}

export class LimitError extends Error {
  constructor(
    readonly usedRaw: bigint,
    readonly limitRaw: bigint,
  ) {
    super("Daily spending limit reached.");
    this.name = "LimitError";
  }
}
