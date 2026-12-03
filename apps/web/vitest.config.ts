import { resolve } from "node:path";
import { defineConfig, mergeConfig } from "vitest/config";
import shared from "../../vitest.shared";

export default mergeConfig(
  shared,
  defineConfig({
    esbuild: { jsx: "automatic" },
    resolve: { alias: [{ find: /^@\//, replacement: `${resolve(__dirname)}/` }] },
    test: { environment: "jsdom", exclude: ["**/node_modules/**", "**/.next/**"] },
  }),
);
