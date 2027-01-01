// The same game scored on two phones: both are kept, and a person chooses (hard problem 8).
import { expect, test, type Page, type TestInfo } from "@playwright/test";

import { heading, menu, unique } from "./helpers";
import { arrived, phone, server, settled } from "./offline";
import { begin, finish, guest, keys, setUp } from "./table";

test.setTimeout(300_000);

/** Both phones, cut off, score one game with the same two people: one of them typed on each. */
async function both(info: TestInfo, choose: (page: Page) => Promise<void>) {
  const made = await server();
  const game = await made.game(unique("Twice Game"));
  const one = await made.player(unique("Twice One"));
  const name = unique("Guest");
  const devices = [await phone(info, "first"), await phone(info, "second")];
  const pages: Page[] = [];
  for (const device of devices) {
    const page = await device.start();
    await settled(page);
    pages.push(page);
  }
  for (const [at, device] of devices.entries()) {
    const page = pages[at]!;
    await device.line.cut();
    await setUp(page, game.name, [one.name]);
    await guest(page, name);
    await begin(page, game.name);
    await keys(page, one.name, at ? "31" : "30");
    await keys(page, name, "7");
    await finish(page);
    await expect(page.getByText("Waiting to upload.", { exact: false })).toBeVisible();
  }
  for (const [at, device] of devices.entries()) {
    await device.line.mend();
    await arrived(pages[at]!);
  }
  const pairs = async () =>
    (await made.get("/duplicates")).pairs.filter(
      (pair: { plays: { play: { game_id: string } }[] }) => pair.plays[0]!.play.game_id === game.id,
    );
  expect(await made.plays(game.id)).toHaveLength(2);
  expect(await pairs()).toHaveLength(1);

  // The first phone has the other's play once it has synced again.
  const page = pages[0]!;
  await menu(page, "Settings").click();
  await page.getByRole("button", { name: "Sync now" }).click();
  await arrived(page);
  await page.getByRole("link", { name: "Two plays may be one game" }).click();
  await heading(page, "Two plays may be one game");
  const pair = page.locator("section.block").filter({ hasText: game.name });
  await expect(pair).toContainText("there are two records of this");
  await choose(pair as unknown as Page);
  await expect.poll(async () => (await pairs()).length).toBe(0);
  return {
    page,
    plays: () => made.plays(game.id),
    done: async () => {
      for (const device of devices) await device.done();
    },
  };
}

test("keep both: two games", async ({}, info) => {
  const found = await both(info, (pair) =>
    pair.getByRole("button", { name: "Keep both: two games" }).click(),
  );
  expect(await found.plays()).toHaveLength(2);
  await found.done();
});

test("keep one, and take it back", async ({}, info) => {
  const found = await both(info, (pair) =>
    pair.getByRole("button", { name: "Keep this one" }).first().click(),
  );
  expect(await found.plays()).toHaveLength(1);
  await found.page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await found.plays()).length).toBe(2);
  await found.done();
});
