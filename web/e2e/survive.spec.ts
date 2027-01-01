// A game in progress outlives a dead battery and an update of the app.
import { expect, test } from "@playwright/test";

import { heading, menu, unique, url } from "./helpers";
import { arrived, phone, server, settled } from "./offline";
import { begin, cell, finish, guest, keys, setUp } from "./table";
import { updating } from "./updating";

test.setTimeout(240_000);

const row = (label: string, more: object = {}) => ({
  label,
  labels: {},
  type: "number",
  value: null,
  negative: false,
  repeatable: false,
  is_extra: false,
  color: null,
  text_color: null,
  show_with_expansions: [],
  min_players: null,
  max_players: null,
  ...more,
});

async function prepared(sheet: boolean) {
  const made = await server();
  const game = await made.game(unique("Survive Game"));
  const one = await made.player(unique("Survive One"));
  if (sheet) {
    const section = {
      kind: "group",
      label: "",
      max_repeat: null,
      has_subtotal: false,
      hide_label: false,
      is_extra: false,
      rows: [row("Coins"), row("Cards")],
    };
    const layout = { format: 1, lang: null, score_type: "bestTotalWins", sections: [section] };
    await made.post("/sheets", { game_id: game.id, name: "Survive sheet", layout });
  }
  return { made, game, one };
}

test("killed in mid-game", async ({}, info) => {
  const { made, game, one } = await prepared(true);
  const name = unique("Guest");
  const device = await phone(info);
  let page = await device.start();
  await settled(page);
  await device.line.cut();

  await setUp(page, game.name, [one.name]);
  await guest(page, name);
  await expect(page.getByRole("radio", { name: /Survive sheet/ })).toBeChecked();
  await begin(page, game.name);
  await page.getByRole("button", { name: "Start the timer" }).click();
  await cell(page, "Coins", one.name).fill("12");
  await cell(page, "Cards", one.name).fill("3+4");
  await cell(page, "Coins", name).fill("9");
  await expect(page.getByRole("timer")).not.toHaveText("0:00");
  // What was typed is on the disk within this.
  await page.waitForTimeout(500);
  await device.kill();

  page = await device.start({ offline: true });
  await page.goto("/play");
  await page.getByRole("link", { name: "Continue" }).click();
  await heading(page, game.name);
  await expect(cell(page, "Coins", one.name)).toHaveValue("12");
  await expect(cell(page, "Cards", one.name)).toHaveValue("3+4");
  await expect(cell(page, "Coins", name)).toHaveValue("9");
  await expect(page.getByRole("timer")).not.toHaveText("0:00");
  await finish(page);
  await expect(page.getByText("Waiting to upload.", { exact: false })).toBeVisible();

  await device.line.mend();
  await arrived(page);
  const plays = await made.plays(game.id);
  expect(plays).toHaveLength(1);
  expect(plays[0].players.map((seat: { score_text: string }) => seat.score_text)).toEqual([
    "19",
    "9",
  ]);
  await device.done();
});

test("an update in mid-game", async ({}, info) => {
  const { game, one } = await prepared(false);
  const between = await updating(url("work"));
  const device = await phone(info, "first", { target: between.url });
  const page = await device.start();
  await settled(page);
  await setUp(page, game.name, [one.name]);
  await begin(page, game.name);
  await keys(page, one.name, "27");

  between.update();
  await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())!.update());
  await expect(page.getByText("A new version is ready")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Reload" }).click();
  await expect(page.getByText("A new version is ready")).toHaveCount(0);
  await heading(page, game.name);
  await expect(page.getByLabel(`Score of ${one.name}`)).toHaveValue("27");
  await menu(page, "Home").click();
  await expect(page.getByRole("link", { name: `Continue ${game.name}` })).toBeVisible();
  await device.done();
  between.close();
});
