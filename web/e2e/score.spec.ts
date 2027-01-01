// Score a game with two people and a guest, keep it over a reload, and overrule a winner.
import { expect, test, type Page } from "@playwright/test";

import { heading, serverOf, unique, url, workFirst } from "./helpers";

test.use({ baseURL: url("work"), storageState: workFirst });

const person = (page: Page, name: string) => page.getByRole("group", { name, exact: true });

/** Choose someone by name in the picker of people. */
async function choose(page: Page, name: string): Promise<void> {
  await page.getByLabel("Add a person", { exact: true }).fill(name);
  await page.getByRole("button", { name, exact: true }).click();
  await expect(page.getByRole("button", { name: `Remove ${name}` })).toBeVisible();
}

/** What a login is called in the picker: its player, or else the login itself. */
async function nameOf(page: Page, display: string): Promise<string> {
  const server = serverOf(page);
  const users = await server.get("/users");
  const { id } = users.find((user: { display_name: string }) => user.display_name === display);
  const { players } = await server.get("/records");
  return players.find((player: { user_id: string }) => player.user_id === id)?.name ?? display;
}

async function start(page: Page, game: string, people: string[]): Promise<void> {
  await page.goto("/play");
  await heading(page, "Play");
  const change = page.getByRole("button", { name: "Change the game" });
  await expect(page.getByRole("button", { name: "Start scoring" })).toBeVisible();
  if (await change.count()) await change.click();
  await page.getByLabel("Game", { exact: true }).fill(game);
  await page.getByRole("button", { name: game, exact: true }).click();
  // The people of the last play are already there.
  const remove = page.getByRole("button", { name: /^Remove / });
  while (await remove.count()) await remove.first().click();
  for (const name of people) await choose(page, name);
}

async function type(page: Page, name: string, keys: string): Promise<void> {
  await person(page, name).getByRole("button", { name, exact: true }).click();
  const pad = page.getByRole("group", { name: `Keys for ${name}` });
  for (const key of keys) await pad.getByRole("button", { name: key, exact: true }).click();
}

test("two people and a guest, then an overruled winner", async ({ page }) => {
  const server = serverOf(page);
  const game = await server.game(unique("Score Game"));
  const guest = unique("Guest");
  await page.goto("/");
  const first = await nameOf(page, "First");
  const second = await nameOf(page, "Second");

  await start(page, game.name, [first, second]);
  // The guest is added on the spot.
  await page.getByLabel("Add a person", { exact: true }).fill(guest);
  await page.getByRole("button", { name: `Add “${guest}”` }).click();
  await expect(page.getByRole("button", { name: `Remove ${guest}` })).toBeVisible();
  await page.getByRole("button", { name: "Start scoring" }).click();
  await heading(page, game.name);

  await type(page, first, "23+4");
  await type(page, second, "30");
  await type(page, guest, "9");
  const total = page.getByLabel(`Total of ${first}`);
  await expect(total).toHaveText("27");
  await expect(page.getByText(`Leading: ${second}`)).toBeVisible();

  await page.reload();
  await heading(page, game.name);
  await expect(total).toHaveText("27");
  await expect(page.getByLabel(`Score of ${guest}`)).toHaveValue("9");

  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByRole("checkbox", { name: `${second} won` })).toBeChecked();
  await page.getByRole("button", { name: "Save the play" }).click();
  await expect(page.getByRole("list", { name: "People" })).toContainText(guest);
  let listed = await server.plays(game.id);
  expect(listed).toHaveLength(1);
  expect(listed[0].players.map((seat: { winner: boolean }) => seat.winner)).toEqual([
    false,
    true,
    false,
  ]);

  await start(page, game.name, [first, second]);
  await page.getByRole("button", { name: "Start scoring" }).click();
  await type(page, first, "10");
  await type(page, second, "20");
  await page.getByRole("button", { name: "Finish" }).click();
  await page.getByRole("checkbox", { name: `${second} won` }).uncheck();
  await page.getByRole("checkbox", { name: `${first} won` }).check();
  await page.getByLabel("Why? (optional)").fill("more coins");
  await page.getByRole("button", { name: "Save the play" }).click();
  await expect(page.getByText("more coins")).toBeVisible();
  listed = await server.plays(game.id);
  expect(listed).toHaveLength(2);
  const { play } = await server.get(`/plays/${page.url().split("/").at(-1)}`);
  expect(play.manual_winner).toBe(true);
  expect(play.players.map((seat: { winner: boolean }) => seat.winner)).toEqual([true, false]);
});
