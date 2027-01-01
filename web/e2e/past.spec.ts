// Record a past play, with an expansion and a place added on the spot, and find it by year.
import { expect, test } from "@playwright/test";

import { heading, serverOf, unique, url, workFirst } from "./helpers";

test.use({ baseURL: url("work"), storageState: workFirst });

test("a play of last year", async ({ page }) => {
  const server = serverOf(page);
  const game = await server.game(unique("Past Game"));
  const one = await server.player(unique("Past One"));
  const two = await server.player(unique("Past Two"));
  const expansion = unique("Past Expansion");
  const place = unique("Past Place");
  const year = new Date().getFullYear() - 1;

  await page.goto("/past");
  await heading(page, "Record a past play");
  await page.getByLabel("Game", { exact: true }).fill(game.name);
  await page.getByRole("button", { name: game.name, exact: true }).click();
  await page.getByLabel("Day", { exact: true }).fill(`${year}-06-15`);
  await page.getByRole("button", { name: "Add an expansion" }).click();
  await page.getByLabel("Expansion", { exact: true }).fill(expansion);
  await page.getByRole("button", { name: `Add “${expansion}”` }).click();
  await expect(page.getByRole("button", { name: `Remove ${expansion}` })).toBeVisible();
  await page.getByRole("button", { name: "Change the place" }).click();
  await page.getByLabel("Place", { exact: true }).fill(place);
  await page.getByRole("button", { name: `Add “${place}”` }).click();
  await expect(page.getByText(place)).toBeVisible();
  for (const name of [one.name, two.name]) {
    await page.getByLabel("Add a person", { exact: true }).fill(name);
    await page.getByRole("button", { name, exact: true }).click();
  }
  await page.getByLabel(`Score of ${one.name}`).fill("12");
  await page.getByLabel(`Score of ${two.name}`).fill("15");
  await page.getByRole("button", { name: "Record the play" }).click();
  await heading(page, game.name);
  await expect(page.getByText(expansion)).toBeVisible();

  await page.goto("/history");
  await page.getByLabel("Year").selectOption(String(year));
  await page.getByLabel("Game", { exact: true }).selectOption(game.id);
  await expect(page.getByRole("status").first()).toHaveText("1 play");
  await expect(page.getByRole("list", { name: "Plays" })).toContainText(`${two.name} 15 won`);
  const [listed] = await server.plays(game.id);
  expect(listed).toMatchObject({ played_on: `${year}-06-15`, place, expansions: [expansion] });
});
