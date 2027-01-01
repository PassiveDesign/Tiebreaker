// Acceptance 2: every hand-worked figure of cases/statistics.json, the file the server is held
// to by tests/test_statistics.py, worked out by the phone.
import { describe, expect, it } from "vitest";

import type { Stored } from "../src/local/db";
import { history } from "../src/local/listing";
import { snapshot } from "../src/local/snapshot";
import * as statistics from "../src/local/statistics";
import { parse } from "../src/lib/scores";
import cases from "./cases/statistics.json";

interface CasePlay {
  day: string;
  game: string;
  place: string | null;
  seats: (string | boolean | null)[][];
  ignored?: boolean;
  then?: string;
  expansions?: string[];
}

interface Chosen {
  year?: string;
  place?: string;
  game?: string;
}

const plays = cases.plays as unknown as CasePlay[];
const records: Stored[] = [];

function add(type: string, id: string, data: object): void {
  records.push({ generation: 1, type, id, first: records.length, version: 1, data: { id, ...data } });
}

for (const [name, rules] of Object.entries(cases.games)) {
  const defaults = { cooperative: false, highest_wins: true, no_points: false };
  add("game", name, { name, ...defaults, ...rules });
}
for (const name of cases.players) add("player", name, { name, is_anonymous: false });
for (const name of cases.places) add("place", name, { name });
add("player", "N", { name: "Anonymous player", is_anonymous: true });

plays.forEach((play, index) => {
  // Deleted and not brought back: it is not in the copy.
  if (play.then === "delete") return;
  const id = `play-${String(index).padStart(3, "0")}`;
  add("play", id, {
    game_id: play.game,
    place_id: play.place,
    played_on: play.day,
    entered_at: null,
    ignored: play.ignored ?? false,
    players: play.seats.map(([who, text, winner, team], position) => {
      const score = parse(text as string | null);
      return {
        id: `${id}:${position}`,
        position,
        player_id: who === "?" ? null : who,
        name: null,
        score_text: score.text,
        score_total: score.total,
        winner,
        team: team ?? null,
      };
    }),
    expansions: (play.expansions ?? []).map((game_id) => ({ game_id })),
    cells: [],
  });
});

const copy = snapshot(records, []);
const filter = (chosen: Chosen) => ({
  year: chosen.year,
  place_id: chosen.place,
  game_id: chosen.game,
});

const rows = (people: ReturnType<typeof statistics.overview>["people"]) =>
  people.map((person) => {
    if (person.counted) expect(person.win_rate).toBeCloseTo(person.wins / person.counted, 9);
    else expect(person.win_rate).toBeNull();
    return [person.name, person.plays, person.counted, person.wins];
  });

describe("statistics from the copy", () => {
  it("gives the overview", () => {
    const found = statistics.overview(copy, {});
    expect(found.plays).toBe(cases.overview.plays);
    expect(found.games.map((game) => [game.name, game.plays, game.last_played_on])).toEqual(
      cases.overview.games,
    );
    expect(rows(found.people)).toEqual(cases.overview.people);
    expect(statistics.overview(copy, { year: "2025" }).plays).toBe(cases.overview.plays_in_2025);
  });

  for (const item of cases.game_statistics) {
    it(`gives ${item.game} ${JSON.stringify(item.filter)}`, () => {
      const found = statistics.game(copy, copy.games.get(item.game)!, filter(item.filter));
      expect([found.plays, found.last_played_on]).toEqual([item.plays, item.last]);
      expect(rows(found.people)).toEqual(item.people);
      expect(found.best).toBe(item.best);
      if (item.average === null) expect(found.average).toBeNull();
      else expect(found.average).toBeCloseTo(item.average[0]! / item.average[1]!, 9);
    });
  }

  for (const item of cases.person_statistics) {
    it(`gives ${item.person} ${JSON.stringify(item.filter)}`, () => {
      const who = copy.players.get(item.person)!;
      const found = statistics.person(copy, who, filter(item.filter));
      expect([found.plays, found.counted, found.wins]).toEqual([
        item.plays,
        item.counted,
        item.wins,
      ]);
      expect(found.win_rate === null).toBe(item.counted === 0);
      expect(found.games.map((game) => [game.name, game.plays])).toEqual(item.games);
    });
  }

  for (const item of cases.head_to_head) {
    it(`sets ${item.a} against ${item.b} ${JSON.stringify(item.filter)}`, () => {
      const a = copy.players.get(item.a)!;
      const b = copy.players.get(item.b)!;
      const found = statistics.headToHead(copy, a, b, filter(item.filter));
      const { a: _, b: __, filter: ___, ...expected } = item;
      expect(found).toMatchObject(expected);
      const swapped = statistics.headToHead(copy, b, a, filter(item.filter));
      expect([swapped.a_wins, swapped.b_wins]).toEqual([found.b_wins, found.a_wins]);
    });
  }

  it("keeps the history in step", () => {
    const extra = history(copy, { expansion_id: "Extra" }, 0, 10).items;
    expect(extra.map((item) => item.played_on)).toEqual(["2025-05-01"]);
    const all = history(copy, {}, 0, 100).items;
    expect(all.find((item) => item.played_on === "2025-05-02")!.player_count).toBe(3);
  });
});
