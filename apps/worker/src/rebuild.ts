// Full replay: rebuilds every projection table from chain_events. Run with the worker stopped.
import { connect } from "@chronoseal/db";
import { replayAll } from "./indexer/indexer.js";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}
const { db, close } = connect(url, { max: 1 });
const n = await db.transaction((tx) => replayAll(tx));
console.log(`replayed ${n} events`);
await close();
