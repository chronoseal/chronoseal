#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Chronoseal } from "@chronoseal/sdk";
import { createServer, DEFAULT_MAX_SPEND_USDG_PER_DAY } from "./server.js";

async function main() {
  const cs = await Chronoseal.fromEnv();
  const server = createServer(cs, { maxSpendUsdgPerDay: process.env.CHRONOSEAL_MAX_SPEND_USDG_PER_DAY || DEFAULT_MAX_SPEND_USDG_PER_DAY });
  await server.connect(new StdioServerTransport());
}

main().catch((e: unknown) => {
  // stdout carries the protocol; diagnostics go to stderr only.
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
