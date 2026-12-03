import { defineConfig } from "tsup";

// The workspace packages are bundled in, so the published SDK has no unpublished dependencies.
export default defineConfig([
  {
    entry: { index: "src/index.ts" },
    format: ["esm", "cjs"],
    dts: true,
    sourcemap: true,
    clean: true,
    target: "node20",
    noExternal: [/^@chronoseal\//],
  },
  {
    entry: { cli: "src/cli.ts" },
    format: ["esm"],
    sourcemap: true,
    target: "node20",
    noExternal: [/^@chronoseal\//],
  },
]);
