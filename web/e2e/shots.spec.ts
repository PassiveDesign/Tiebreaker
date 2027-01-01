// Screenshots of each page, narrow and wide, light and dark.
import { test } from "@playwright/test";

import { heading, state, url } from "./helpers";

const PAGES = [
  // "fresh" is never claimed in this job.
  { name: "setup", server: "fresh", path: "/", title: "Create the first account", signedIn: false },
  { name: "sign-in", server: "main", path: "/", title: "Sign in", signedIn: false },
  { name: "home", server: "main", path: "/", title: "Home", signedIn: true },
  { name: "settings", server: "main", path: "/settings", title: "Settings", signedIn: true },
] as const;
const SIZES = [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
];

test("takes screenshots", async ({ browser }) => {
  test.setTimeout(300_000);
  for (const shown of PAGES) {
    for (const viewport of SIZES) {
      for (const colorScheme of ["light", "dark"] as const) {
        const context = await browser.newContext({
          baseURL: url(shown.server),
          viewport,
          colorScheme,
          storageState: shown.signedIn ? state : undefined,
        });
        const page = await context.newPage();
        await page.goto(shown.path);
        await heading(page, shown.title);
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({ path: `shots/${shown.name}-${viewport.width}-${colorScheme}.png` });
        await context.close();
      }
    }
  }
});
