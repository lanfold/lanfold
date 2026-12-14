import { defineConfig, devices } from "@playwright/test";

const PORT = 5174;

// End-to-end tests against `vite dev` with the dev-only fake API (no Rust needed).
export default defineConfig({
  testDir: "./e2e",
  testMatch: "*.e2e.ts",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    locale: "th-TH",
    timezoneId: "Asia/Bangkok",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "desktop", grep: /@desktop/, use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 1000 } } },
    // Design: phone layout at 390px.
    { name: "phone", grep: /@phone/, use: { ...devices["Desktop Chrome"], viewport: { width: 390, height: 844 }, hasTouch: true } },
  ],
  webServer: {
    command: `pnpm exec vite --port ${PORT} --strictPort --bypass-lock`,
    url: `http://localhost:${PORT}/api/v1/login-options`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
