// Sheets: built at 390 px, used, changed and copied; and an imported one, shown and reused.
import { expect, test, type Page } from "@playwright/test";

import { fullSheet } from "./full-sheet";
import { heading, menu, reply, serverOf, unique, url, workFirst } from "./helpers";
import { begin, cell, choose, finish, setUp } from "./table";

test.setTimeout(240_000);
test.use({ baseURL: url("work"), storageState: workFirst, viewport: { width: 390, height: 844 } });

const line = (page: Page, name: string) => page.getByRole("group", { name, exact: true });
const total = (page: Page, name: string) =>
  page.getByLabel(`Total of ${name}`, { exact: true }).first();

async function named(page: Page, at: string, name: string): Promise<void> {
  await line(page, at).getByLabel("Name of the line").fill(name);
}

/** Nothing reaches past the side of the screen. */
async function fits(page: Page): Promise<void> {
  const wider = await page.evaluate(() => {
    const main = document.querySelector("main")!;
    return main.scrollWidth - main.clientWidth;
  });
  expect(wider).toBeLessThanOrEqual(0);
}

async function build(page: Page, expansion: string): Promise<void> {
  await page.getByRole("link", { name: "New sheet" }).click();
  await heading(page, "A new sheet");
  await page.getByLabel("Name of the sheet").fill("Built");
  await page.getByLabel("Name of group 1").fill("Main");
  await page.getByLabel("Show a subtotal").check();
  await named(page, "Line 1", "Coins");
  await line(page, "Coins").getByRole("radio", { name: "Red" }).check();
  const add = page.getByRole("button", { name: "Add a line to group 1" });
  await add.click();
  await named(page, "Line 2", "Penalty");
  await line(page, "Penalty").getByLabel("Counts").selectOption("minus");
  await add.click();
  await named(page, "Line 3", "Bonus");
  await line(page, "Bonus").getByLabel("Kind").selectOption("checkbox");
  await line(page, "Bonus").getByLabel("Points it is worth").fill("3");
  await add.click();
  await named(page, "Line 4", "Longest");
  await line(page, "Longest").getByLabel("Kind").selectOption("radio");
  await line(page, "Longest").getByLabel("Points it is worth").fill("5");
  await add.click();
  await named(page, "Line 5", "Extra bit");
  await line(page, "Extra bit").getByLabel(expansion).check();
  await add.click();
  await named(page, "Line 6", "Crowd");
  await line(page, "Crowd").getByLabel("From how many people").fill("3");
  await page.getByRole("button", { name: "Add a round" }).click();
  await named(page, "Line 1", "Points");
  await fits(page);
  await page.getByRole("button", { name: "Save the sheet" }).click();
  await expect(page.getByRole("list", { name: "Sheets" })).toContainText("Built");
}

test("built at 390 px and used", async ({ page }) => {
  const server = serverOf(page);
  const game = await server.game(unique("Sheet Game"));
  const other = await server.game(unique("Other Game"));
  const expansion = await server.game(unique("Sheet Expansion"), { is_expansion: true });
  const one = await server.player(unique("Sheet One"));
  const two = await server.player(unique("Sheet Two"));
  const [a, b] = [one.name, two.name];

  await page.goto(`/games/${game.id}/sheets`);
  await build(page, expansion.name);

  await setUp(page, game.name, [a, b]);
  await expect(page.getByRole("radio", { name: /Built/ })).toBeChecked();
  await begin(page, game.name);
  await expect(line(page, "Extra bit")).toHaveCount(0);
  await expect(line(page, "Crowd")).toHaveCount(0);
  await expect(line(page, "Coins").locator(".chip")).toHaveCSS(
    "background-color",
    "rgb(179, 38, 30)",
  );
  await cell(page, "Coins", a).fill("10");
  await cell(page, "Coins", b).fill("9");
  await cell(page, "Penalty", a).fill("2");
  await cell(page, "Bonus", b).check();
  await cell(page, "Longest", a).click();
  await cell(page, "Points, Round 1", a).fill("1");
  await cell(page, "Points, Round 1", b).fill("2");
  await page.getByRole("button", { name: "Add a round" }).click();
  await cell(page, "Points, Round 2", a).fill("3");
  await cell(page, "Points, Round 2", b).fill("4");
  await expect(total(page, a)).toHaveText("17");
  await expect(total(page, b)).toHaveText("18");
  await fits(page);
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByRole("checkbox", { name: `${b} won` })).toBeChecked();
  await page.getByRole("button", { name: "Save the play" }).click();
  await expect(page).toHaveURL(/\/plays\//);
  await heading(page, game.name);
  const played = page.url();
  const first = (await server.get(`/plays/${played.split("/").at(-1)}`)).play;
  expect(first.players.map((seat: { score_total: number }) => seat.score_total)).toEqual([17, 18]);
  expect(first.players.map((seat: { winner: boolean }) => seat.winner)).toEqual([false, true]);

  // A game begun before the sheet is changed.
  await setUp(page, game.name, [a, b]);
  await expect(page.getByRole("radio", { name: /Built/ })).toBeChecked();
  await begin(page, game.name);
  const begun = page.url();

  await page.goto(`/games/${game.id}/sheets`);
  await page.getByRole("link", { name: "Edit" }).click();
  await heading(page, "Change a sheet");
  await page.locator("summary").filter({ hasText: "Coins" }).click();
  await line(page, "Coins").getByLabel("Name of the line").fill("Gold");
  await page.getByRole("button", { name: "Add a line to group 1" }).click();
  await named(page, "Line 7", "Late");
  await page.getByRole("button", { name: "Save the sheet" }).click();
  await expect(page.getByRole("list", { name: "Sheets" })).toContainText("8 lines");

  // The old play shows the sheet it was scored on.
  await page.goto(played);
  const sheet = page.getByRole("region", { name: "The sheet" });
  await expect(sheet).toContainText("Coins");
  await expect(sheet).not.toContainText("Gold");
  await page.goto(begun);
  await expect(line(page, "Coins")).toBeVisible();
  await expect(line(page, "Gold")).toHaveCount(0);
  await setUp(page, game.name, [a, b]);
  await expect(page.getByRole("radio", { name: /Built/ })).toBeChecked();
  await begin(page, game.name);
  await expect(line(page, "Gold")).toBeVisible();
  await expect(line(page, "Late")).toBeVisible();

  await page.goto(`/games/${game.id}/sheets`);
  await page.getByRole("button", { name: "Copy to another game" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("searchbox", { name: "Game to copy to" }).fill(other.name);
  await dialog.getByRole("button", { name: other.name, exact: true }).click();
  await heading(page, `Score sheets of ${other.name}`);
  await expect(page.getByRole("list", { name: "Sheets" })).toContainText("Built");
});

test("every imported feature", async ({ page }) => {
  const server = serverOf(page);
  const text = JSON.stringify(fullSheet);
  const preview = await server.post("/imports/preview", { text });
  await server.post("/imports", { text, digest: preview.digest });
  const records = await server.get("/records");
  const game = records.games.find((item: { name: string }) => item.name === "Sheet Game");
  const plays = await server.plays(game.id);
  const filled = plays.find((item: { played_on: string }) => item.played_on === "2020-04-01");

  await page.goto(`/plays/${filled.id}`);
  const sheet = page.getByRole("region", { name: "The sheet" });
  const at = (address: string) => sheet.locator(`[data-address="${address}"]`);
  await expect(at("0.0.0.0")).toContainText("Line One (de)");
  await expect(at("1.1.0.0")).toContainText("2. (de)");
  await expect(at("0.0.1.0")).toContainText("− counts against");
  await expect(at("0.0.3.0")).toContainText("extra");
  await expect(at("0.0.4.0")).toContainText("with Sheet Expansion");
  await expect(at("0.0.5.0")).toBeVisible();
  await expect(at("0.0.6.0")).toHaveCount(0);
  await expect(at("0.0.2.1").locator("dd")).toHaveText(["–", "–", "–"]);
  await expect(at("1.2.0.0").locator("dd")).toHaveText(["–", "–", "–"]);
  await expect(at("0.0.7.0")).toContainText("✓ 3");
  await expect(at("0.0.8.0")).toContainText("✓ 5");
  await expect(at("0.0.0.0").locator(".chip")).toHaveCSS("background-color", "rgb(27, 127, 77)");
  await expect(at("0.0.0.0").locator(".chip")).toHaveCSS("color", "rgb(255, 255, 255)");
  await expect(sheet.getByRole("heading", { name: "Group" })).toBeVisible();
  await expect(sheet.getByRole("heading", { name: "Round 3" })).toBeVisible();

  // A new game on the same sheet.
  const people = ["Player One", "Player Two"];
  await setUp(page, "Sheet Game", people);
  await expect(page.getByRole("radio", { name: /Sheet 1/ })).toBeChecked();
  await begin(page, "Sheet Game");
  const shown = (name: string) => line(page, name);
  await expect(shown("Line Expansion (de)")).toHaveCount(0);
  await expect(shown("Line Crowd (de)")).toHaveCount(0);
  await expect(shown("Line Pair (de)")).toBeVisible();
  await shown("Line Three (de)").getByRole("button", { name: "Add a line" }).click();
  await cell(page, "Line Three (de) (2)", "Player One").fill("4");
  await cell(page, "1. (de), Round 1", "Player One").fill("6");
  await page.getByRole("button", { name: "Add a round" }).click();
  await cell(page, "2. (de), Round 2", "Player One").fill("7");
  await cell(page, "Line Two (de)", "Player One").fill("2");
  await cell(page, "Line Tick (de)", "Player Two").check();
  await cell(page, "Line Choice (de)", "Player Two").click();
  await expect(total(page, "Player One")).toHaveText("15");
  await expect(total(page, "Player Two")).toHaveText("8");
  await finish(page);
  await heading(page, "Sheet Game");
  const saved = (await server.get(`/plays/${page.url().split("/").at(-1)}`)).play;
  expect(saved.players.map((seat: { score_total: number }) => seat.score_total)).toEqual([15, 8]);

  // With the expansion and a third person.
  await menu(page, "Play").click();
  await setUp(page, "Sheet Game", [...people]);
  await choose(page, "Player Three");
  await page.getByRole("button", { name: "Add an expansion" }).click();
  await page.getByLabel("Expansion", { exact: true }).fill("Sheet Expansion");
  await page.getByRole("button", { name: "Sheet Expansion", exact: true }).click();
  await begin(page, "Sheet Game");
  await expect(shown("Line Expansion (de)")).toBeVisible();
  await expect(shown("Line Crowd (de)")).toBeVisible();
  await expect(shown("Line Pair (de)")).toHaveCount(0);
});
