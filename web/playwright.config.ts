import { defineConfig } from "@playwright/test";

// Run by scripts/ci/e2e.sh, which starts the servers and sets the addresses. CI runs one job per
// project, so that each has its own server with nobody set up.
const phone = { width: 390, height: 844 };
const desktop = { width: 1280, height: 800 };
const pages = /shots/;
const many = /many\.spec\.ts/;
const others = [pages, many];

export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  retries: 0,
  forbidOnly: true,
  globalTimeout: 20 * 60 * 1000,
  globalSetup: "./e2e/global-setup.ts",
  reporter: [["list"]],
  // Only the phones of offline.ts have the worker.
  use: { baseURL: process.env.E2E_MAIN_URL, trace: "retain-on-failure", serviceWorkers: "block" },
  projects: [
    { name: "phone", testIgnore: others, use: { viewport: phone, hasTouch: true } },
    { name: "desktop", testIgnore: others, use: { viewport: desktop } },
    // The owner's browser.
    { name: "firefox", testIgnore: others, use: { browserName: "firefox", viewport: phone } },
    {
      name: "firefox-wide",
      testIgnore: others,
      use: { browserName: "firefox", viewport: desktop },
    },
    { name: "shots", testMatch: /shots\.spec\.ts/ },
    // 5,000 plays: scrolling and the speed of the statistics.
    { name: "many", testMatch: many, use: { viewport: phone } },
    { name: "many-firefox", testMatch: many, use: { browserName: "firefox", viewport: phone } },
  ],
});
