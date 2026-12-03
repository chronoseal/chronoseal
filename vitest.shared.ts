import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

const root = import.meta.dirname;
const src = (p: string) => resolve(root, p);

/** Tests import workspace packages from source, so no build step is needed before testing. */
export default defineConfig({
  resolve: {
    alias: [
      { find: /^@chronoseal\/core$/, replacement: src("packages/core/src/index.ts") },
      { find: /^@chronoseal\/chain$/, replacement: src("packages/chain/src/index.ts") },
      { find: /^@chronoseal\/db$/, replacement: src("packages/db/src/index.ts") },
      { find: /^@chronoseal\/db\/memory$/, replacement: src("packages/db/src/memory.ts") },
      { find: /^@chronoseal\/outbound$/, replacement: src("packages/outbound/src/index.ts") },
      { find: /^@chronoseal\/sdk$/, replacement: src("packages/sdk/src/index.ts") },
      { find: /^@chronoseal\/testkit$/, replacement: src("packages/testkit/src/index.ts") },
    ],
  },
  test: { testTimeout: 60_000, hookTimeout: 180_000 },
});
