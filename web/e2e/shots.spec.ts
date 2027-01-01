// Screenshots of each page, narrow and wide, light and dark.
import { test } from "@playwright/test";

import { heading, url, workFirst } from "./helpers";
import { screens } from "./screens";

const SIZES = [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
];
const NAMES = [
  "home",
  "settings",
  "play",
  "score",
  "history",
  "play-page",
  "play-edit",
  "statistics",
  "statistics-game",
  "statistics-person",
  "head-to-head",
  "import",
  "records",
  "bin",
  "sheets",
  "sheet-edit",
  "score-sheet",
  "play-sheet",
  "waiting",
  "twice",
  "offline-home",
];

test("takes screenshots", async ({ browser }) => {
  test.setTimeout(900_000);
  const made = (await screens(browser)).filter((screen) => NAMES.includes(screen.name));
  if (made.length !== NAMES.length) throw new Error("a screen is missing");
  const pages = [
    // "fresh" is never claimed in this job.
    {
      name: "setup",
      signedIn: false,
      show: async (page: import("@playwright/test").Page) => {
        await page.goto(url("fresh"));
        await heading(page, "Create the first account");
      },
    },
    {
      name: "sign-in",
      signedIn: false,
      show: async (page: import("@playwright/test").Page) => {
        await page.goto("/");
        await heading(page, "Sign in");
      },
    },
    ...made.map((screen) => ({ ...screen, signedIn: true })),
  ];
  for (const shown of pages) {
    for (const viewport of SIZES) {
      for (const colorScheme of ["light", "dark"] as const) {
        const context = await browser.newContext({
          baseURL: url("work"),
          viewport,
          colorScheme,
          storageState: shown.signedIn ? workFirst : undefined,
        });
        const page = await context.newPage();
        await shown.show(page);
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({ path: `shots/${shown.name}-${viewport.width}-${colorScheme}.png` });
        await context.close();
      }
    }
  }
});
