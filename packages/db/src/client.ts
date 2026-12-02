import { drizzle as drizzlePg } from "drizzle-orm/postgres-js";
import { migrate as migratePg } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "./schema.js";

export const migrationsFolder = resolve(dirname(fileURLToPath(import.meta.url)), "../migrations");

export type Database = ReturnType<typeof drizzlePg<typeof schema>>;

/** Connects to Postgres. Use the pooled URL for services and the direct URL for migrations. */
export function connect(url: string, opts: { max?: number } = {}): { db: Database; close: () => Promise<void> } {
  const sql = postgres(url, { max: opts.max ?? 10, prepare: false });
  return { db: drizzlePg(sql, { schema }), close: () => sql.end() };
}

export async function migrate(url: string): Promise<void> {
  const sql = postgres(url, { max: 1 });
  try {
    await migratePg(drizzlePg(sql), { migrationsFolder });
  } finally {
    await sql.end();
  }
}

type TransactionFn = Parameters<Database["transaction"]>[0];

/** A database handle or an open transaction. */
export type Tx = Database | Parameters<TransactionFn>[0];
