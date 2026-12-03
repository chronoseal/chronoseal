import { defineConfig } from "tsup";

export default defineConfig({
  entry: { server: "src/server.ts", main: "src/main.ts" },
  format: ["esm"],
  dts: { entry: { server: "src/server.ts" } },
  sourcemap: true,
  clean: true,
  target: "node20",
});
