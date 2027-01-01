// Rename a game and join two guests, each with its effect first; and a join that is refused.
import { expect, test } from "@playwright/test";

import { heading, serverOf, unique, url, workFirst } from "./helpers";

test.use({ baseURL: url("work"), storageState: workFirst });

test("rename, join and a refusal", async ({ page }) => {
  const server = serverOf(page);
  const game = await server.game(unique("Records Game"));
  const one = await server.player(unique("Records One"));
  const again = await server.player(unique("Records Again"));
  const other = await server.player(unique("Records Other"));
  await server.play(game.id, [
    [one.id, "1"],
    [other.id, "2"],
  ]);
  await server.play(game.id, [[again.id, "3"]]);
  const renamed = `${game.name} renamed`;

  await page.goto("/records");
  await heading(page, "Games, players and places");
  await page.getByRole("button", { name: `Rename ${game.name}`, exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("2 plays will show the new name.");
  await dialog.getByLabel("Name").fill(renamed);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("list", { name: "Games" })).toContainText(renamed);

  await page.getByRole("button", { name: `Join ${again.name}`, exact: true }).click();
  await dialog.getByLabel("Join with").selectOption(one.id);
  await expect(dialog).toContainText(`1 play will name ${one.name} instead of ${again.name}.`);
  await expect(dialog).toContainText("This cannot be undone.");
  await dialog.getByRole("button", { name: "Join them" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Players" })).not.toContainText(again.name);

  await page.getByRole("button", { name: `Join ${other.name}`, exact: true }).click();
  await dialog.getByLabel("Join with").selectOption(one.id);
  await expect(dialog).toContainText("cannot be joined");
  await expect(dialog.getByRole("button", { name: "Join them" })).toBeDisabled();

  const records = await server.get("/records");
  const names = records.players.map((player: { name: string }) => player.name);
  expect(names).toContain(other.name);
  expect(names).not.toContain(again.name);
  expect(await server.plays(game.id)).toHaveLength(2);
});
