import { hangLimits } from "../../tooling/repository/scripts/test-limits.mjs";
import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config.mjs";

export default mergeConfig(viteConfig, defineConfig({ test: hangLimits }));
