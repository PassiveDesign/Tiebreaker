// An automated accessibility check of every page, light and dark, and of its shape.
import { expect, test } from "@playwright/test";

import { check, shape } from "./axe";
import { heading, state } from "./helpers";

const SCREENS = [
  { path: "/", title: "Sign in", signedIn: false },
  { path: "/", title: "Home", signedIn: true },
  { path: "/settings", title: "Settings", signedIn: true },
];

test.skip(({ browserName }) => browserName !== "chromium", "Chromium is enough for this");

for (const colorScheme of ["light", "dark"] as const) {
  test(`pages, ${colorScheme}`, async ({ browser, contextOptions, viewport, baseURL }) => {
    const bad: string[] = [];
    for (const screen of SCREENS) {
      const context = await browser.newContext({
        ...contextOptions,
        baseURL,
        viewport,
        colorScheme,
        storageState: screen.signedIn ? state : undefined,
      });
      const page = await context.newPage();
      await page.goto(screen.path);
      await heading(page, screen.title);
      const where = `${screen.title} ${colorScheme}`;
      bad.push(...(await check(page, where)), ...(await shape(page, where)));
      await context.close();
    }
    expect(bad).toEqual([]);
  });
}
