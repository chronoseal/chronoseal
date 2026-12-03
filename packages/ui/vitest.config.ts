import { defineConfig, mergeConfig } from "vitest/config";
import shared from "../../vitest.shared";

export default mergeConfig(shared, defineConfig({ esbuild: { jsx: "automatic" }, test: { environment: "jsdom" } }));
