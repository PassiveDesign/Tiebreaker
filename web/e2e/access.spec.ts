// An automated accessibility check of every page, light and dark, and of its shape.
import { expect, test } from "@playwright/test";

import { check, shape } from "./axe";
import { heading, url, workFirst } from "./helpers";
import { screens } from "./screens";

test.skip(({ browserName }) => browserName !== "chromium", "Chromium is enough for this");

for (const colorScheme of ["light", "dark"] as const) {
  test(`pages, ${colorScheme}`, async ({ browser, contextOptions, viewport }) => {
    test.setTimeout(300_000);
    const bad: string[] = [];
    const options = { ...contextOptions, viewport, colorScheme, baseURL: url("work") };
    const signedOut = await browser.newContext(options);
    const first = await signedOut.newPage();
    await first.goto("/");
    await heading(first, "Sign in");
    bad.push(...(await check(first, `Sign in ${colorScheme}`)));
    bad.push(...(await shape(first, `Sign in ${colorScheme}`)));
    await signedOut.close();

    for (const screen of await screens(browser, options)) {
      const context = await browser.newContext({ ...options, storageState: workFirst });
      const page = await context.newPage();
      await screen.show(page);
      const where = `${screen.name} ${colorScheme}`;
      bad.push(...(await check(page, where)), ...(await shape(page, where)));
      await context.close();
    }
    expect(bad).toEqual([]);
  });
}
