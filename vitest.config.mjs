import { hangLimits } from "../../tooling/repository/scripts/test-limits.mjs";
import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config.mjs";

export default mergeConfig(
  viteConfig,
  defineConfig({
    resolve: {
      // Tests that run Prints' own backend stand in only this specifier.
      alias: {
        "cloudflare:workers": `${import.meta.dirname}/backend/test/cloudflare-workers.fixture.ts`,
      },
    },
    test: hangLimits,
  }),
);
