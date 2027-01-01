// Back up now, and both downloads.
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

import { heading, serverOf, url, workFirst } from "./helpers";

test.use({ baseURL: url("work"), storageState: workFirst });

test("back up now and download everything", async ({ page }) => {
  const server = serverOf(page);
  await page.goto("/settings");
  await heading(page, "Settings");
  // One of the server's own may be on its way.
  await expect.poll(async () => (await server.get("/backups")).running).toBe(false);
  const kept = (await server.get("/backups")).kept;
  await page.getByRole("button", { name: "Back up now" }).click();
  // At least one more: the nightly one may fall due at the same time.
  await expect
    .poll(async () => (await server.get("/backups")).kept)
    .toBeGreaterThanOrEqual(Math.min(kept + 1, 14));

  for (const [link, name, start] of [
    ["Everything, as JSON", /^tiebreaker-.*\.json$/, '{"format": "tiebreaker-export"'],
    ["Plays, as CSV", /^tiebreaker-plays-.*\.csv$/, '\ufeff"Play ID"'],
  ] as const) {
    const waiting = page.waitForEvent("download");
    await page.getByRole("link", { name: link }).click();
    const download = await waiting;
    expect(download.suggestedFilename()).toMatch(name);
    const text = await readFile((await download.path())!, "utf-8");
    expect(text.startsWith(start)).toBe(true);
  }
});
