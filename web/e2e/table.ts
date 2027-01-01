// Setting up a game and scoring it, as a person does. Nothing here loads a page.
import { expect, type Page } from "@playwright/test";

import { heading, menu } from "./helpers";

export async function choose(page: Page, name: string): Promise<void> {
  await page.getByLabel("Add a person", { exact: true }).fill(name);
  await page.getByRole("button", { name, exact: true }).click();
  await expect(page.getByRole("button", { name: `Remove ${name}` })).toBeVisible();
}

/** Somebody who is not in the records yet. */
export async function guest(page: Page, name: string): Promise<void> {
  await page.getByLabel("Add a person", { exact: true }).fill(name);
  await page.getByRole("button", { name: `Add “${name}”` }).click();
  await expect(page.getByRole("button", { name: `Remove ${name}` })).toBeVisible();
}

/** On the Play page: the game, and nobody of an earlier play. */
export async function setUp(page: Page, game: string, people: string[]): Promise<void> {
  await menu(page, "Play").click();
  await heading(page, "Play");
  const start = page.getByRole("button", { name: "Start scoring" });
  await expect(start).toBeVisible();
  const change = page.getByRole("button", { name: "Change the game" });
  if (await change.count()) await change.click();
  await page.getByLabel("Game", { exact: true }).fill(game);
  await page.getByRole("button", { name: game, exact: true }).click();
  const remove = page.getByRole("button", { name: /^Remove / });
  while (await remove.count()) await remove.first().click();
  for (const name of people) await choose(page, name);
}

export async function begin(page: Page, game: string): Promise<void> {
  await page.getByRole("button", { name: "Start scoring" }).click();
  await heading(page, game);
}

/** Keys of the pad, into one person's plain score. */
export async function keys(page: Page, name: string, typed: string): Promise<void> {
  await page
    .getByRole("group", { name, exact: true })
    .getByRole("button", { name, exact: true })
    .click();
  const pad = page.getByRole("group", { name: `Keys for ${name}` });
  for (const key of typed) await pad.getByRole("button", { name: key, exact: true }).click();
}

/** Into one cell of a sheet. */
export const cell = (page: Page, line: string, name: string) =>
  page.getByLabel(`${line} of ${name}`, { exact: true });

export async function finish(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Finish" }).click();
  await page.getByRole("button", { name: "Save the play" }).click();
  // The score page has the same heading as the play's.
  await expect(page).toHaveURL(/\/plays\//);
}
