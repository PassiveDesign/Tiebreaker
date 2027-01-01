// Every screen, made ready on "work" with records of its own, for the checks and the pictures.
import { expect, type Browser, type BrowserContextOptions, type Page } from "@playwright/test";

import { heading, menu, serverOf, unique, url, workFirst } from "./helpers";
import { server as somebody, upToDate } from "./offline";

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

function sheetLayout() {
  const section = {
    kind: "group",
    label: "Main",
    max_repeat: null,
    has_subtotal: true,
    hide_label: false,
    is_extra: false,
    rows: [
      row("Coins", { color: "#b3261e", text_color: "#ffffff", repeatable: true }),
      row("Penalty", { negative: true, color: "#f2c500", text_color: "#000000" }),
      row("Bonus", { type: "checkbox", value: "3" }),
      row("Longest", { type: "radio", value: "5", is_extra: true }),
    ],
  };
  const round = { ...section, kind: "round", label: "Round", rows: [row("Points")] };
  return { format: 1, lang: null, score_type: "bestTotalWins", sections: [section, round] };
}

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
  // A game with a sheet of every kind of line, and one play on it.
  const sheeted = await server.game(unique("Sheet Shown"));
  const layout = sheetLayout();
  const sheet = (await server.post("/sheets", { game_id: sheeted.id, name: "Shown sheet", layout }))
    .sheet;
  const filled = (
    await server.post("/plays", {
      game_id: sheeted.id,
      played_on: "2026-03-02",
      sheet_version_id: sheet.versions[0].id,
      players: [
        { player_id: one.id, cells: { "0.0.0.0": "12", "0.0.1.0": "3", "1.0.0.0": "4" } },
        { player_id: two.id, cells: { "0.0.0.0": "9", "0.0.2.0": "5" } },
      ],
    })
  ).play;
  // The same game recorded by both logins, so that a person is asked.
  const twice = await server.game(unique("Twice Shown"));
  await server.play(twice.id, seats);
  const other = await somebody("second");
  await other.play(twice.id, seats);
  await other.dispose();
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

  const pick = async (shown: Page, name: string) => {
    await shown.getByLabel("Game", { exact: true }).fill(name);
    await shown.getByRole("button", { name, exact: true }).click();
  };
  const person = async (shown: Page, name: string) => {
    await shown.getByLabel("Add a person", { exact: true }).fill(name);
    await shown.getByRole("button", { name, exact: true }).click();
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
    {
      name: "sheets",
      show: at(`/games/${sheeted.id}/sheets`, `Score sheets of ${sheeted.name}`, loaded("usual")),
    },
    {
      name: "sheet-edit",
      show: async (shown) => {
        await at(`/sheets/${sheet.id}/edit`, "Change a sheet", loaded("Add a group"))(shown);
        await shown.locator("summary").filter({ hasText: "Coins" }).click();
      },
    },
    {
      name: "score-sheet",
      show: async (shown) => {
        await at("/play", "Play", loaded("Start scoring"))(shown);
        const change = shown.getByRole("button", { name: "Change the game" });
        if (await change.count()) await change.click();
        await pick(shown, sheeted.name);
        const remove = shown.getByRole("button", { name: /^Remove / });
        while (await remove.count()) await remove.first().click();
        for (const name of [one.name, two.name]) await person(shown, name);
        await expect(shown.getByRole("radio", { name: /Shown sheet/ })).toBeChecked();
        await shown.getByRole("button", { name: "Start scoring" }).click();
        await heading(shown, sheeted.name);
        await shown.getByLabel(`Coins of ${one.name}`).fill("12");
      },
    },
    {
      name: "play-sheet",
      show: at(`/plays/${filled.id}`, sheeted.name, loaded("Shown sheet")),
    },
    {
      name: "waiting",
      show: async (shown) => {
        await shown.goto("/");
        await upToDate(shown);
        await shown.context().setOffline(true);
        await shown.getByRole("link", { name: "Record a past play" }).click();
        await pick(shown, game.name);
        await person(shown, one.name);
        await shown.getByRole("button", { name: "Record the play" }).click();
        await heading(shown, game.name);
        await menu(shown, "Home").click();
        await shown.getByRole("link", { name: "1 waiting to upload" }).click();
        await heading(shown, "Waiting to upload");
        await expect(shown.getByRole("list", { name: "Waiting" })).toContainText(game.name);
      },
    },
    { name: "twice", show: at("/twice", "Two plays may be one game", loaded("Keep this one")) },
    {
      name: "offline-home",
      show: async (shown) => {
        await shown.goto("/");
        await upToDate(shown);
        await shown.context().setOffline(true);
        await expect(shown.getByText(/^Offline\. /)).toBeVisible({ timeout: 60_000 });
      },
    },
  ];
}
