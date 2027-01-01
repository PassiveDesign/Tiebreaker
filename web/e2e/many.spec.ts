// 5,000 invented plays: the history scrolls smoothly, and a statistics page answers in time.
// The limits are the plan's. A miss is answered by a faster program, never by a wider limit.
import { expect, test, type Page } from "@playwright/test";

import { heading, menu, passphrase, reply, signIn, url } from "./helpers";
import { upToDate } from "./offline";

test.use({ baseURL: url("many") });

const FRAME_95 = 50;
const FRAME_MOST = 250;
const ROWS = 60;
const END_MS = 1000;
const ANSWER_MS = 300;

const stamp = "2026-01-01 12:00:00";
const uuid = (kind: number, number: number) =>
  `eeeeeeee-${kind}000-4000-8000-${String(number).padStart(12, "0")}`;

/** 60 games, 12 people, 4 places, 2 to 5 seats, ten years. Game 60 is the very first play. */
function invented(from: number, to: number): string {
  const numbered = (count: number, kind: number, name: string) =>
    Array.from({ length: count }, (_, at) => ({
      id: at + 1,
      uuid: uuid(kind, at + 1),
      name: `${name} ${at + 1}`,
      highestWins: true,
      modificationDate: stamp,
    }));
  let state = from + 1;
  const random = (below: number) => {
    state = (state * 48271) % 2147483647;
    return state % below;
  };
  const plays = [];
  for (let number = from; number < to; number++) {
    const year = 2016 + Math.floor(number / 500);
    const inYear = number % 500;
    const day = `${year}-${String(1 + Math.floor(inYear / 42)).padStart(2, "0")}-${String(
      1 + (inYear % 28),
    ).padStart(2, "0")}`;
    const seats = new Set([1]);
    const wanted = 2 + random(4);
    while (seats.size < wanted) seats.add(1 + random(12));
    plays.push({
      uuid: uuid(4, number + 1),
      gameRefId: number === 0 ? 60 : 1 + Math.min(random(59), random(59)),
      locationRefId: 1 + random(4),
      playDate: `${number === 0 ? "2015-01-01" : day} 19:00:00`,
      entryDate: `${number === 0 ? "2015-01-01" : day} 20:00:00`,
      playerScores: [...seats].map((player, at) => ({
        playerRefId: player,
        score: String(random(100)),
        winner: at === 0,
      })),
    });
  }
  return JSON.stringify({
    games: numbered(60, 1, "Many Game"),
    players: numbered(12, 2, "Many Person"),
    locations: numbered(4, 3, "Many Place"),
    plays,
    userInfo: { meRefId: 1 },
  });
}

test.beforeAll(async ({ playwright }) => {
  test.setTimeout(300_000);
  const context = await playwright.request.newContext({ baseURL: url("many") });
  const setup = await context.post("/api/v1/setup", {
    headers: { "X-Tiebreaker-CSRF": "1" },
    data: {
      code: process.env.E2E_MANY_CODE,
      username: "first",
      display_name: "First",
      password: passphrase(),
    },
  });
  // After a failed test a new worker comes here again; the plays are there already.
  if (!setup.ok()) return;
  const made = await setup.json();
  const headers = { "X-Tiebreaker-CSRF": made.csrf_token as string };
  for (const [from, to] of [
    [0, 2500],
    [2500, 5000],
  ] as const) {
    const text = invented(from, to);
    const options = { headers, timeout: 120_000 };
    const preview = await reply(
      await context.post("/api/v1/imports/preview", { ...options, data: { text } }),
      "the preview",
    );
    await reply(
      await context.post("/api/v1/imports", {
        ...options,
        data: { text, digest: preview.digest },
      }),
      "the import",
    );
  }
  await context.dispose();
});

const say = (what: string, ms: number, project: string) =>
  console.log(`TIME ${what} ${Math.round(ms)} (${project})`);

/** Signed in, and with the phone's first copy made, so that it slows nothing that is timed. */
async function open(page: Page, project: string): Promise<void> {
  await page.goto("/");
  await signIn(page, "first", passphrase());
  await heading(page, "Home");
  const began = Date.now();
  await upToDate(page);
  say("first-copy", Date.now() - began, project);
}

test("the history scrolls smoothly", async ({ page }, info) => {
  test.setTimeout(120_000);
  await open(page, info.project.name);
  await menu(page, "History").click();
  await expect(page.getByRole("status").filter({ hasText: "plays" })).toHaveText("5000 plays");
  await expect(page.getByRole("list", { name: "Plays" }).getByRole("link").first()).toBeVisible();

  const scrolled = await page.evaluate(async () => {
    const main = document.querySelector("main")!;
    const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));
    const rows = () => main.querySelectorAll(".virtual > li").length;
    const gaps: number[] = [];
    let most = 0;
    let before = await frame();
    for (let step = 0; step < 300; step++) {
      main.scrollTop += 400;
      const now = await frame();
      gaps.push(now - before);
      before = now;
      most = Math.max(most, rows());
    }
    const jumped = performance.now();
    main.scrollTop = main.scrollHeight;
    let end = Infinity;
    while (performance.now() - jumped < 10_000) {
      await frame();
      most = Math.max(most, rows());
      // The list's height settles while it is drawn: stay at the end.
      main.scrollTop = main.scrollHeight;
      const last = main.querySelector('.virtual > li[aria-posinset="5000"]');
      if (last?.textContent?.includes("Many Game 60")) {
        end = performance.now() - jumped;
        break;
      }
    }
    gaps.sort((a, b) => a - b);
    return { p95: gaps[Math.floor(gaps.length * 0.95) - 1]!, longest: gaps.at(-1)!, most, end };
  });
  say("frame-gap-95", scrolled.p95, info.project.name);
  say("frame-gap-longest", scrolled.longest, info.project.name);
  say("rows-most", scrolled.most, info.project.name);
  say("jump-to-end", scrolled.end, info.project.name);
  expect(scrolled.p95).toBeLessThanOrEqual(FRAME_95);
  expect(scrolled.longest).toBeLessThanOrEqual(FRAME_MOST);
  expect(scrolled.most).toBeLessThanOrEqual(ROWS);
  expect(scrolled.end).toBeLessThanOrEqual(END_MS);
});

/** From the press until the figures are there, timed in the page itself. */
async function press(page: Page, target: string, figures: string, value?: string): Promise<number> {
  return page.evaluate(
    async ({ target, figures, value }) => {
      const element = document.querySelector<HTMLElement>(target)!;
      const started = performance.now();
      if (value === undefined) element.click();
      else {
        (element as HTMLSelectElement).value = value;
        element.dispatchEvent(new Event("change", { bubbles: true }));
      }
      while (!document.querySelector(figures)) {
        if (performance.now() - started > 10_000) throw new Error("no figures");
        await new Promise((resolve) => setTimeout(resolve, 2));
      }
      return performance.now() - started;
    },
    { target, figures, value },
  );
}

test("the statistics answer within 300 ms", async ({ page }, info) => {
  test.setTimeout(180_000);
  await open(page, info.project.name);
  const replies: [string, number][] = [];
  page.on("requestfinished", (request) => {
    const { pathname, search } = new URL(request.url());
    // A download of the copy is not a page waiting for its answer.
    if (!pathname.startsWith("/api/v1/") || pathname === "/api/v1/sync") return;
    const timing = request.timing();
    replies.push([pathname + search, timing.responseEnd - timing.requestStart]);
  });

  const data = await page.request.get(`${url("many")}/api/v1/statistics`);
  const overview = await data.json();
  const game = overview.games[0].game_id;
  const [a, b] = overview.people.map((row: { player_id: string }) => row.player_id);
  const times: Record<string, number[]> = { overview: [], game: [], person: [], pair: [] };
  const table = "table.figures-table tbody tr";
  const home = async () => {
    await menu(page, "Home").click();
    await heading(page, "Home");
    await page.waitForLoadState("networkidle");
  };
  const tab = '.bottom-tabs a[href="/statistics"]';

  for (let visit = 0; visit < 5; visit++) {
    await home();
    times.overview!.push(await press(page, tab, table));
    await page.waitForLoadState("networkidle");
    times.game!.push(await press(page, `a[href="/statistics/games/${game}"]`, ".facts-list dd"));
    await page.waitForLoadState("networkidle");
    await home();
    await press(page, tab, table);
    times.person!.push(await press(page, `a[href="/statistics/people/${a}"]`, ".facts-list dd"));
    await page.waitForLoadState("networkidle");
    await page.goto(`/statistics/head-to-head?a=${a}`);
    await expect(page.getByLabel("Second person")).toBeVisible();
    await expect(page.locator(`select option[value="${b}"]`).first()).toBeAttached();
    await page.waitForLoadState("networkidle");
    const second = ".pair .field:nth-child(2) select";
    times.pair!.push(await press(page, second, ".facts-list dd", b));
    await page.waitForLoadState("networkidle");
  }

  const slowest = new Map<string, number>();
  for (const [path, ms] of replies) {
    const name = path.replace(/[0-9a-f-]{36}/g, ":id");
    slowest.set(name, Math.max(slowest.get(name) ?? 0, ms));
  }
  for (const [path, ms] of slowest) say(`reply ${path}`, ms, info.project.name);
  for (const [name, measured] of Object.entries(times)) {
    const median = [...measured].sort((x, y) => x - y)[2]!;
    say(`page ${name} median`, median, info.project.name);
    expect.soft(median, name).toBeLessThanOrEqual(ANSWER_MS);
  }
  const statistics = replies.filter(([path]) => path.startsWith("/api/v1/statistics"));
  expect(statistics.length).toBeGreaterThanOrEqual(20);
  for (const [path, ms] of replies) expect.soft(ms, path).toBeLessThanOrEqual(ANSWER_MS);
});

test("the statistics come from the copy without the server", async ({ page, context }, info) => {
  test.setTimeout(300_000);
  await open(page, info.project.name);
  const { games, people } = await (
    await page.request.get(`${url("many")}/api/v1/statistics`)
  ).json();
  const game = games[0].game_id;
  const [a, b] = people.map((row: { player_id: string }) => row.player_id);
  await context.setOffline(true);
  await expect(page.getByText(/^Offline\. /)).toBeVisible({ timeout: 60_000 });

  const table = "table.figures-table tbody tr";
  const tab = '.bottom-tabs a[href="/statistics"]';
  const time = async (name: string, target: string, figures: string, value?: string) =>
    say(`offline ${name}`, await press(page, target, figures, value), info.project.name);
  await time("overview", tab, table);
  await time("game", `a[href="/statistics/games/${game}"]`, ".facts-list dd");
  await menu(page, "Statistics").click();
  await expect(page.locator(table).first()).toBeVisible();
  await time("person", `a[href="/statistics/people/${a}"]`, ".facts-list dd");
  await menu(page, "Statistics").click();
  await page.getByRole("link", { name: "Head-to-head" }).click();
  await page.getByLabel("First person").selectOption(a);
  await time("pair", ".pair .field:nth-child(2) select", ".facts-list dd", b);
});
