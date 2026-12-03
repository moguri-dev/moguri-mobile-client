import { defineConfig, devices } from "@playwright/test";

// Each test starts its own fake gateway serving the built dist/, so run `npm run build` first (npm run test:e2e does).
export default defineConfig({
  testDir: "e2e",
  timeout: 30_000,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: { trace: "retain-on-failure" },
  projects: [
    { name: "android-chrome", use: { ...devices["Pixel 7"] } },
    // Phone-sized Chromium with an iPhone viewport. Real iOS Safari checks are manual (docs/phase-0-spike.md).
    { name: "iphone-viewport", use: { ...devices["iPhone 15"], browserName: "chromium", defaultBrowserType: "chromium" } },
  ],
});
