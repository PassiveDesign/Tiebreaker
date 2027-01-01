// Correct a play, delete it and undo, delete it and bring it back from the bin.
import { expect, test } from "@playwright/test";

import { heading, serverOf, unique, url, workFirst } from "./helpers";

test.use({ baseURL: url("work"), storageState: workFirst });

test("correct, delete, undo and the bin", async ({ page }) => {
  const server = serverOf(page);
  const game = await server.game(unique("Correct Game"));
  const one = await server.player(unique("Correct One"));
  const two = await server.player(unique("Correct Two"));
  const made = await server.play(game.id, [
    [one.id, "10"],
    [two.id, "8"],
  ]);
  const held = async () => (await server.get(`/plays/${made.id}`)).play;

  await page.goto(`/plays/${made.id}`);
  await heading(page, game.name);
  await page.getByRole("link", { name: "Correct", exact: true }).click();
  await heading(page, "Correct a play");
  await page.getByLabel(`Score of ${one.name}`).fill("50");
  await page.getByLabel("Notes").fill("Counted again");
  await page.getByRole("button", { name: "Save" }).click();
  await heading(page, game.name);
  await expect(page.getByText("Counted again")).toBeVisible();
  expect((await held()).players[0].score_text).toBe("50");

  const remove = async () => {
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await page.getByRole("button", { name: "Delete play" }).click();
    await heading(page, "History");
    expect((await held()).deleted_at).not.toBeNull();
  };
  await remove();
  await page.getByRole("button", { name: "Undo" }).click();
  await heading(page, game.name);
  expect((await held()).deleted_at).toBeNull();

  await remove();
  await page.getByRole("link", { name: "Bin", exact: true }).click();
  await heading(page, "Bin");
  await page
    .getByRole("listitem")
    .filter({ hasText: game.name })
    .getByRole("button", { name: "Bring back" })
    .click();
  await expect(page.getByRole("listitem").filter({ hasText: game.name })).toHaveCount(0);
  expect((await held()).deleted_at).toBeNull();
});
