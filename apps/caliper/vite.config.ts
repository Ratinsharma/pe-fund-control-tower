import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { execSync } from "node:child_process";
import pkg from "./package.json" with { type: "json" };

function buildSha(): string {
  if (process.env.CALIPER_BUILD_SHA) return process.env.CALIPER_BUILD_SHA;
  try {
    return execSync("git rev-parse HEAD", { encoding: "utf8" }).trim();
  } catch {
    return "dev";
  }
}

export default defineConfig({
  plugins: [react()],
  define: {
    __CALIPER_VERSION__: JSON.stringify(pkg.version),
    __CALIPER_BUILD_SHA__: JSON.stringify(buildSha()),
  },
  resolve: {
    alias: {
      "@caliper/engine": resolve(__dirname, "../../packages/engine/src/index.ts"),
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    modulePreload: {
      polyfill: false,
    },
  },
});
