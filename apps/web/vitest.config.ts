import { availableParallelism } from "node:os";
import { dictionaryAliases, regionalDictionaryAssets } from "./dictionary-assets.ts";
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [vue(), regionalDictionaryAssets()],
  resolve: { alias: dictionaryAliases },
  test: {
    environment: "happy-dom",
    setupFiles: ["src/tests/setup.ts"],
    include: ["src/**/*.test.ts"],
    // Concurrent happy-dom workspaces compete for CPU while mounting lazy drawing tools.
    maxWorkers: process.env.CI && availableParallelism() > 8 ? 8 : undefined,
    testTimeout: 15_000,
    server: {
      deps: {
        inline: ["tdesign-vue-next"],
      },
    },
  },
});
