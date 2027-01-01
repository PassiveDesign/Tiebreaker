import { defineConfig } from "@playwright/test";

// Run by scripts/ci/e2e.sh, which starts the servers and sets the addresses. CI runs one job per
// project, so that each has its own server with nobody set up.
const phone = { width: 390, height: 844 };
const desktop = { width: 1280, height: 800 };
const pages = /shots/;

export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  retries: 0,
  forbidOnly: true,
  globalTimeout: 20 * 60 * 1000,
  globalSetup: "./e2e/global-setup.ts",
  reporter: [["list"]],
  use: { baseURL: process.env.E2E_MAIN_URL, trace: "retain-on-failure" },
  projects: [
    { name: "phone", testIgnore: pages, use: { viewport: phone, hasTouch: true } },
    { name: "desktop", testIgnore: pages, use: { viewport: desktop } },
    // The owner's browser.
    { name: "firefox", testIgnore: pages, use: { browserName: "firefox", viewport: phone } },
    {
      name: "firefox-wide",
      testIgnore: pages,
      use: { browserName: "firefox", viewport: desktop },
    },
    { name: "shots", testMatch: /shots\.spec\.ts/ },
  ],
});
