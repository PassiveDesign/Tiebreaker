// Import with a preview: nothing changes before "Import", and the same file adds nothing.
import { expect, test } from "@playwright/test";

import { heading, serverOf, unique, url, workFirst } from "./helpers";

test.use({ baseURL: url("work"), storageState: workFirst });

const stamp = "2026-01-01 12:00:00";

function file(tag: string) {
  // Identifiers of their own for each run, so that one server can take the file again.
  const uuid = (kind: number, number: number) =>
    `${tag}-${kind}000-4000-8000-${String(number).padStart(12, "0")}`;
  const players = [`${tag} Alpha`, `${tag} Beta`].map((name, at) => ({
    id: at + 1,
    uuid: uuid(1, at + 1),
    name,
    modificationDate: stamp,
  }));
  const play = (number: number, comments = "") => ({
    uuid: uuid(4, number),
    gameRefId: 1,
    locationRefId: 1,
    playDate: `2025-02-0${number} 19:00:00`,
    entryDate: `2025-02-0${number} 20:00:00`,
    comments,
    playerScores: [
      { playerRefId: 1, score: "10", winner: true },
      { playerRefId: 2, score: "8", winner: false },
    ],
  });
  const data = (plays: object[]) =>
    JSON.stringify({
      games: [{ id: 1, uuid: uuid(2, 1), name: `${tag} Game`, highestWins: true }],
      players,
      locations: [{ id: 1, uuid: uuid(3, 1), name: `${tag} Place` }],
      plays,
      userInfo: { meRefId: 1 },
    });
  return {
    first: data([play(1), play(2)]),
    later: data([play(1, "Added later"), play(2), play(3)]),
  };
}

test("preview, pair, import, import again, then a change", async ({ page }) => {
  const server = serverOf(page);
  const tag = Math.floor(Math.random() * 0xffffffff)
    .toString(16)
    .padStart(8, "0");
  const { first, later } = file(tag);
  const choose = (text: string) =>
    page.getByLabel("The export file (.json)").setInputFiles({
      name: `${unique("export")}.json`,
      mimeType: "application/json",
      buffer: Buffer.from(text),
    });
  const overview = () => server.get("/overview");
  const before = await overview();

  await page.goto("/import");
  await heading(page, "Import from BG Stats");
  await choose(first);
  await expect(page.getByRole("heading", { name: "Nothing has been changed yet" })).toBeVisible();
  await expect(page.getByRole("row", { name: /^Plays/ })).toContainText("2");
  expect(await overview()).toEqual(before);

  // The second login is paired here, if no run before has paired it.
  const pairing = page.getByLabel("Second is");
  if (await pairing.count()) await pairing.selectOption({ label: `${tag} Beta (2 plays)` });
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Imported" })).toBeVisible();
  await expect(page.getByText("Plays: 2 added, 0 changed")).toBeVisible();
  expect((await overview()).plays).toBe(before.plays + 2);

  await page.reload();
  await choose(first);
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.getByRole("heading", { name: "There was nothing new" })).toBeVisible();

  await page.reload();
  await choose(later);
  await page.getByText("Changes offered (1)").click();
  await page.getByRole("checkbox", { name: /^Change / }).check();
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.getByText("Plays: 1 added, 1 changed")).toBeVisible();
  expect((await overview()).plays).toBe(before.plays + 3);
  const records = await server.get("/records");
  const game = records.games.find((item: { name: string }) => item.name === `${tag} Game`);
  const oldest = (await server.plays(game.id)).at(-1);
  expect((await server.get(`/plays/${oldest.id}`)).play.comments).toBe("Added later");
});
