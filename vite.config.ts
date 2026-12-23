import { readFileSync } from "node:fs";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

const gateway = process.env.MOGURI_PHONE_GATEWAY ?? "http://127.0.0.1:8787";
const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };

export default defineConfig({
  plugins: [react()],
  // About shows it; see src/build.ts.
  define: { __MOGURI_PHONE_VERSION__: JSON.stringify(version) },
  server: { proxy: { "/phone": { target: gateway, ws: true } } },
  build: {
    target: ["chrome120", "safari17"],
    // The prebuilt SDK chunk is ~700 kB (~195 kB gzip), like the desktop renderer's.
    chunkSizeWarningLimit: 750,
    // The installed SDK is one prebuilt module; keep it in its own chunk, in strict order with the code that uses it.
    rolldownOptions: { output: { comments: { legal: true, annotation: false, jsdoc: false }, strictExecutionOrder: true, codeSplitting: { groups: [
      { name: "shared", test: /[\\/]node_modules[\\/]@moguri-dev[\\/]sdk[\\/]/ },
    ] } } },
  },
  test: { environment: "jsdom", testTimeout: 15_000, include: ["tests/**/*.test.{ts,tsx}"] },
});
