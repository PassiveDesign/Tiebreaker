// Every screen, made ready on "work" with records of its own, for the checks and the pictures.
import { expect, type Browser, type BrowserContextOptions, type Page } from "@playwright/test";

import { heading, serverOf, unique, url, workFirst } from "./helpers";

export interface Screen {
  name: string;
  /** Leave the page showing the screen. */
  show: (page: Page) => Promise<void>;
}

const at =
  (path: string, title: string, ready?: (page: Page) => Promise<void>) => async (page: Page) => {
    await page.goto(path);
    await heading(page, title);
    await ready?.(page);
  };

/** Records, plays and one binned play, made once; then the screens that show them. */
export async function screens(
  browser: Browser,
  options: BrowserContextOptions = {},
): Promise<Screen[]> {
  const context = await browser.newContext({
    ...options,
    baseURL: url("work"),
    storageState: workFirst,
  });
  const page = await context.newPage();
  await page.goto("/");
  const server = serverOf(page);
  const game = await server.game(unique("Shown Game"));
  const one = await server.player(unique("Shown One"));
  const two = await server.player(unique("Shown Two"));
  const seats: [string, string][] = [
    [one.id, "23+4"],
    [two.id, "19"],
  ];
  const play = await server.play(game.id, seats);
  await server.play(game.id, seats, "2025-03-01");
  const binned = await server.play(game.id, seats, "2025-04-01");
  await server.remove(`/plays/${binned.id}?version=1`);
  await context.close();

  const invented = JSON.stringify({
    games: [{ id: 1, uuid: "f1f1f1f1-0000-4000-8000-000000000001", name: "Pictured Game" }],
    players: [{ id: 1, uuid: "f2f2f2f2-0000-4000-8000-000000000001", name: "Pictured One" }],
    plays: [
      {
        uuid: "f4f4f4f4-0000-4000-8000-000000000001",
        gameRefId: 1,
        playDate: "2025-01-01 19:00:00",
        durationMin: 2000,
        playerScores: [{ playerRefId: 1, score: "5" }],
      },
    ],
    userInfo: { meRefId: 1 },
  });
  const loaded = (words: string) => async (shown: Page) => {
    await expect(shown.getByText(words).first()).toBeVisible();
  };

  return [
    { name: "home", show: at("/", "Home", loaded("Latest plays")) },
    { name: "settings", show: at("/settings", "Settings", loaded("Last good backup")) },
    { name: "play", show: at("/play", "Play", loaded("Start scoring")) },
    {
      name: "score",
      show: async (shown) => {
        await at("/play", "Play", loaded("Start scoring"))(shown);
        // The people of the last play are already there.
        const change = shown.getByRole("button", { name: "Change the game" });
        if (await change.count()) await change.click();
        await shown.getByLabel("Game", { exact: true }).fill(game.name);
        await shown.getByRole("button", { name: game.name, exact: true }).click();
        const remove = shown.getByRole("button", { name: /^Remove / });
        while (await remove.count()) await remove.first().click();
        for (const name of [one.name, two.name]) {
          await shown.getByLabel("Add a person", { exact: true }).fill(name);
          await shown.getByRole("button", { name, exact: true }).click();
        }
        await shown.getByRole("button", { name: "Start scoring" }).click();
        await heading(shown, game.name);
        await shown.getByRole("button", { name: one.name, exact: true }).click();
        const pad = shown.getByRole("group", { name: `Keys for ${one.name}` });
        for (const key of "42") await pad.getByRole("button", { name: key, exact: true }).click();
      },
    },
    { name: "past", show: at("/past", "Record a past play", loaded("Add a person")) },
    {
      name: "history",
      // The list, not the filter that has the game's name among its choices.
      show: at("/history", "History", async (shown) => {
        await expect(shown.getByRole("list", { name: "Plays" })).toContainText(game.name);
      }),
    },
    { name: "play-page", show: at(`/plays/${play.id}`, game.name, loaded("Time taken")) },
    {
      name: "play-edit",
      show: at(`/plays/${play.id}/edit`, "Correct a play", loaded("Add a person")),
    },
    {
      name: "stale",
      show: async (shown) => {
        await at(`/plays/${play.id}/edit`, "Correct a play", loaded("Add a person"))(shown);
        const other = serverOf(shown);
        const held = (await other.get(`/plays/${play.id}`)).play;
        await other.put(`/plays/${play.id}`, {
          version: held.version,
          game_id: held.game_id,
          place_id: held.place_id,
          played_on: held.played_on,
          duration_minutes: held.duration_minutes,
          comments: unique("Changed elsewhere"),
          winner_note: held.winner_note,
          ignored: held.ignored,
          expansions: [],
          players: held.players.map((seat: Record<string, unknown>) => ({
            seat_id: seat.id,
            player_id: seat.player_id,
            score_text: seat.score_text,
            winner: seat.winner,
            team: seat.team,
            role: seat.role,
            start_player: seat.start_player,
            new_to_game: seat.new_to_game,
          })),
        });
        await shown.getByLabel("Notes").fill("Mine");
        await shown.getByRole("button", { name: "Save" }).click();
        await expect(shown.getByRole("dialog")).toBeVisible();
      },
    },
    { name: "bin", show: at("/bin", "Bin", loaded("Bring back")) },
    { name: "statistics", show: at("/statistics", "Statistics", loaded("Win rate")) },
    {
      name: "statistics-game",
      show: at(`/statistics/games/${game.id}`, game.name, loaded("Average score")),
    },
    {
      name: "statistics-person",
      show: at(`/statistics/people/${one.id}`, one.name, loaded("Most played")),
    },
    {
      name: "head-to-head",
      show: at(
        `/statistics/head-to-head?a=${one.id}&b=${two.id}`,
        "Head-to-head",
        loaded("No recorded winner"),
      ),
    },
    {
      name: "import",
      show: async (shown) => {
        await at("/import", "Import from BG Stats")(shown);
        await shown.getByLabel("The export file (.json)").setInputFiles({
          name: "export.json",
          mimeType: "application/json",
          buffer: Buffer.from(invented),
        });
        await expect(shown.getByText("Nothing has been changed yet")).toBeVisible();
      },
    },
    { name: "records", show: at("/records", "Games, players and places", loaded(game.name)) },
  ];
}
