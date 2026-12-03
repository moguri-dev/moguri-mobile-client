import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

const gateway = process.env.MOGURI_PHONE_GATEWAY ?? "http://127.0.0.1:8787";

export default defineConfig({
  plugins: [react()],
  server: { proxy: { "/phone": { target: gateway, ws: true } } },
  build: {
    target: ["chrome120", "safari17"],
    // The prebuilt SDK chunk is ~630 kB (~170 kB gzip), like the desktop renderer's.
    chunkSizeWarningLimit: 700,
    // The installed SDK is one prebuilt module; keep it in its own chunk, in strict order with the code that uses it.
    rolldownOptions: { output: { comments: { legal: true, annotation: false, jsdoc: false }, strictExecutionOrder: true, codeSplitting: { groups: [
      { name: "shared", test: /[\\/]node_modules[\\/]@moguri-dev[\\/]sdk[\\/]/ },
    ] } } },
  },
  test: { environment: "jsdom", testTimeout: 15_000, include: ["tests/**/*.test.{ts,tsx}"] },
});
