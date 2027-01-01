// Offline and back again: acceptance 1, and what only a real browser can show of it.
import { expect, request, test, type Page } from "@playwright/test";

import { heading, menu, passphrase, signIn, unique, url, workFirst } from "./helpers";
import { arrived, phone, server, settled, upToDate } from "./offline";
import { begin, choose, finish, guest, keys, setUp } from "./table";

test.setTimeout(240_000);
test.use({ baseURL: url("work"), storageState: workFirst });

const row = (page: Page, name: string) =>
  page.getByRole("row").filter({ has: page.getByRole("rowheader", { name, exact: true }) });
const fact = (page: Page, name: string) =>
  page.locator("dt", { hasText: name }).locator("xpath=following-sibling::dd[1]").first();
const shown = (page: Page) => page.locator("main .page").innerText();

/** A game, two people, a place and three plays of last year and this. */
async function prepared() {
  const made = await server();
  const game = await made.game(unique("Offline Game"));
  const one = await made.player(unique("Offline One"));
  const two = await made.player(unique("Offline Two"));
  const place = await made.place(unique("Offline Place"));
  for (const [day, first, second] of [
    ["2025-03-01", "10", "7"],
    ["2025-04-01", "3", "9"],
    ["2026-01-05", "8", "2"],
  ]) {
    await made.post("/plays", {
      game_id: game.id,
      place_id: place.id,
      played_on: day,
      players: [
        { player_id: one.id, score_text: first },
        { player_id: two.id, score_text: second },
      ],
    });
  }
  return { made, game, one, two, place };
}

type Made = Awaited<ReturnType<typeof prepared>>;

/** The four statistics pages, filtered by year and place, reached by links alone. */
async function statistics(page: Page, { game, one, two, place }: Made): Promise<string[]> {
  const found: string[] = [];
  const filter = async () => {
    await page.getByLabel("Year").selectOption("2025");
    await page.getByLabel("Place").selectOption({ label: place.name });
  };
  await menu(page, "Statistics").click();
  await heading(page, "Statistics");
  await filter();
  await expect(page.getByRole("status").filter({ hasText: /^2 plays$/ })).toBeVisible();
  await expect(row(page, one.name)).toContainText("(1 of 2)");
  found.push(await shown(page));

  await page.getByRole("link", { name: game.name, exact: true }).click();
  await heading(page, game.name);
  await expect(fact(page, "Times played")).toHaveText("2");
  found.push(await shown(page));

  await row(page, one.name).getByRole("link").click();
  await heading(page, one.name);
  await expect(fact(page, "Plays")).toHaveText("2");
  found.push(await shown(page));

  await page.getByRole("link", { name: "All statistics" }).click();
  await page.getByRole("link", { name: "Head-to-head" }).click();
  await heading(page, "Head-to-head");
  await page.getByLabel("First person").selectOption({ label: one.name });
  await page.getByLabel("Second person").selectOption({ label: two.name });
  await expect(fact(page, `Won by ${two.name}`)).toHaveText("1");
  found.push(await shown(page));
  return found;
}

async function past(page: Page, made: Made): Promise<void> {
  await menu(page, "History").click();
  await heading(page, "History");
  await page.getByLabel("Search").fill(made.game.name);
  // The first answer may wait for the server's silence to be noticed.
  await expect(page.getByRole("status").filter({ hasText: /^3 plays$/ })).toBeVisible({
    timeout: 30_000,
  });
  await page.getByLabel("Year").selectOption("2025");
  await expect(page.getByRole("status").filter({ hasText: /^2 plays$/ })).toBeVisible();
  await page.getByRole("list", { name: "Plays" }).getByRole("link").first().click();
  await heading(page, made.game.name);
  await expect(page.getByText(made.place.name)).toBeVisible();
}

/** Score the game with one person and a guest nobody has heard of. */
async function score(page: Page, made: Made, name: string): Promise<void> {
  await setUp(page, made.game.name, [made.one.name]);
  await guest(page, name);
  await begin(page, made.game.name);
  await keys(page, made.one.name, "12");
  await keys(page, name, "5");
  await finish(page);
  await expect(page.getByText("Waiting to upload.", { exact: false })).toBeVisible();
}

const guests = async (made: Made, name: string) =>
  (await made.made.get("/records")).players.filter(
    (player: { name: string }) => player.name === name,
  ).length;

test("the whole evening", async ({}, info) => {
  const made = await prepared();
  const name = unique("Guest");
  const device = await phone(info);
  let page = await device.start();
  await settled(page);
  const online = await statistics(page, made);
  await menu(page, "Home").click();

  // The line goes while the app is open. From here on, links only: nothing is loaded.
  await device.line.cut();
  await page.evaluate(() => ((window as { same?: boolean }).same = true));
  await past(page, made);
  expect(await statistics(page, made)).toEqual(online);

  const before = Date.now();
  await score(page, made, name);
  const after = Date.now();
  await menu(page, "History").click();
  await expect(page.getByRole("list", { name: "Plays" })).toContainText("waiting to upload");
  await expect(page.getByRole("list", { name: "Plays" })).toContainText(name);
  expect(await page.evaluate(() => (window as { same?: boolean }).same)).toBe(true);
  expect(await made.made.plays(made.game.id)).toHaveLength(3);
  expect(await guests(made, name)).toBe(0);

  await device.close();
  page = await device.start({ offline: true });
  await page.goto("/history");
  await expect(page.getByRole("list", { name: "Plays" })).toContainText(name);

  await device.line.mend();
  await arrived(page);
  const plays = await made.made.plays(made.game.id);
  expect(plays).toHaveLength(4);
  expect(await guests(made, name)).toBe(1);
  const sent = plays.find((play: { players: { name: string }[] }) =>
    play.players.some((seat) => seat.name === name),
  );
  const { play } = await made.made.get(`/plays/${sent.id}`);
  // Entered when it was scored, not when it arrived. A second of room for the clocks.
  expect(Date.parse(play.finished_at)).toBeGreaterThanOrEqual(before - 1000);
  expect(Date.parse(play.finished_at)).toBeLessThanOrEqual(after + 1000);
  await device.done();
});

test("a silent network", async ({}, info) => {
  const made = await prepared();
  const device = await phone(info);
  const page = await device.start();
  await settled(page);
  device.line.hang();
  await past(page, made);
  await statistics(page, made);
  await device.done();
});

test("an expired session", async ({}, info) => {
  const made = await prepared();
  const name = unique("Guest");
  const device = await phone(info, "first", { own: true });
  let page = await device.start();
  await settled(page);

  // The server ends this session, from outside.
  const outside = await request.newContext({
    baseURL: url("work"),
    storageState: { cookies: device.cookies, origins: [] },
  });
  const { csrf_token } = await (await outside.get("/api/v1/session")).json();
  const ended = await outside.delete("/api/v1/session", {
    headers: { "X-Tiebreaker-CSRF": csrf_token },
  });
  expect(ended.ok()).toBe(true);
  await outside.dispose();

  await device.close();
  page = await device.start({ offline: true });
  await page.goto("/");
  await heading(page, "Home");
  await past(page, made);
  await statistics(page, made);
  await score(page, made, name);

  await device.line.mend();
  await expect(page.getByText("Your session has ended")).toBeVisible({ timeout: 60_000 });
  expect(await made.made.plays(made.game.id)).toHaveLength(3);
  await page.getByRole("button", { name: "Sign in" }).click();
  await signIn(page, "first", passphrase());
  await arrived(page);
  expect(await made.made.plays(made.game.id)).toHaveLength(4);
  expect(await guests(made, name)).toBe(1);
  await device.done();
});

/** A past play of two people, saved by the pages of a browser without the worker. */
async function record(page: Page, made: Made): Promise<void> {
  await menu(page, "Home").click();
  await page.getByRole("link", { name: "Record a past play" }).click();
  await heading(page, "Record a past play");
  await page.getByLabel("Game", { exact: true }).fill(made.game.name);
  await page.getByRole("button", { name: made.game.name, exact: true }).click();
  await choose(page, made.one.name);
  await page.getByRole("button", { name: "Record the play" }).click();
  await heading(page, made.game.name);
}

test("a queue sent twice adds nothing twice", async ({ page, context }) => {
  const made = await prepared();
  await page.goto("/");
  await upToDate(page);
  await context.setOffline(true);
  await record(page, made);

  const sent: string[][] = [];
  let delivered = 0;
  await page.route("**/api/v1/sync/additions", async (route) => {
    const body = route.request().postDataJSON() as { entries: { id: string }[] };
    sent.push(body.entries.map((entry) => entry.id));
    if (sent.length > 1) return route.continue();
    // It arrives, and the reply is lost on the way back.
    await route.fetch();
    delivered += 1;
    return route.abort();
  });
  await context.setOffline(false);
  await expect.poll(() => delivered, { timeout: 60_000 }).toBe(1);
  expect(await made.made.plays(made.game.id)).toHaveLength(4);
  await menu(page, "Settings").click();
  await page.getByRole("button", { name: "Sync now" }).click();
  await arrived(page);
  expect(sent.length).toBeGreaterThanOrEqual(2);
  expect(sent[1]).toEqual(sent[0]);
  expect(await made.made.plays(made.game.id)).toHaveLength(4);
});

test("a download cut off keeps the copy", async ({ page, context }) => {
  const made = await prepared();
  await page.goto("/");
  await upToDate(page);

  let asked = 0;
  await page.route("**/api/v1/sync?*", async (route) => {
    asked += 1;
    if (asked === 1) {
      // Start again from the beginning.
      const detail = { code: "resync_required", message: "Start again" };
      return route.fulfill({ status: 410, json: { detail } });
    }
    if (asked > 2) return route.abort();
    const address = new URL(route.request().url());
    address.searchParams.set("limit", "2");
    return route.fulfill({ response: await route.fetch({ url: address.href }) });
  });
  await menu(page, "Settings").click();
  await page.getByRole("button", { name: "Sync now" }).click();
  await expect.poll(() => asked, { timeout: 60_000 }).toBeGreaterThanOrEqual(3);

  await context.setOffline(true);
  await past(page, made);
  await statistics(page, made);
});

test("what needs a connection", async ({ page, context }) => {
  const made = await prepared();
  await page.goto("/");
  await upToDate(page);
  await context.setOffline(true);
  await past(page, made);
  for (const name of ["Correct", "Ignore", "Delete"]) {
    await expect(page.getByRole("button", { name, exact: true })).toBeDisabled();
  }
  await expect(page.getByText("Needs a connection")).toBeVisible();
  await menu(page, "Settings").click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeDisabled();

  // Signing out with something waiting asks first. Nobody is signed out here.
  await record(page, made);
  // The server answers that it could not take it now, so it goes on waiting.
  await page.route("**/api/v1/sync/additions", (route) => {
    const body = route.request().postDataJSON() as { entries: { id: string }[] };
    const results = body.entries.map(({ id }) => ({
      id,
      status: "failed",
      code: null,
      message: "Not now",
      errors: [],
      possible_duplicates: [],
    }));
    return route.fulfill({ json: { results } });
  });
  await context.setOffline(false);
  await menu(page, "Settings").click();
  const leave = page.getByRole("button", { name: "Sign out" });
  await expect(leave).toBeEnabled({ timeout: 60_000 });
  await leave.click();
  await expect(page.getByRole("dialog")).toContainText("not uploaded yet");
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
});
