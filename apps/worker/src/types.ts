import type { Database } from "@chronoseal/db";

type TransactionFn = Parameters<Database["transaction"]>[0];

/** A database handle or an open transaction. */
export type Tx = Database | Parameters<TransactionFn>[0];
