// What waits to upload, laid over the copy: the same plays give the same statistics whether
// they still wait or have arrived.
import { describe, expect, it } from "vitest";

import type { Queued, Stored } from "../src/local/db";
import { snapshot } from "../src/local/snapshot";
import * as statistics from "../src/local/statistics";

let seq = 0;
const record = (type: string, id: string, data: object | null): Stored => ({
  generation: 1,
  type,
  id,
  first: ++seq,
  version: 1,
  data: data && { id, ...data },
});

const entry = (
  type: Queued["type"],
  id: string,
  data: Record<string, unknown>,
  state: Queued["state"] = "waiting",
): Queued => ({
  id,
  type,
  data,
  user_id: "u1",
  label: id,
  queued_at: "2026-01-01T10:00:00Z",
  state,
  problem: null,
});

const BASE = [
  record("game", "g", { name: "High", highest_wins: true }),
  record("player", "a", { name: "One", user_id: "u1", is_anonymous: false }),
];

const seats = [
  { player_id: "a", score_text: "3+4", winner: false },
  { player_id: "b", score_text: "9", winner: true },
];
const sent = {
  game_id: "g",
  played_on: "2026-01-01",
  players: seats,
  started_at: "2026-01-01T09:00:00.500Z",
  entered_at: "2026-01-01T10:00:00.500Z",
};

const GUEST = entry("player", "b", { name: "Guest" });
const PLAY = entry("play", "p", sent);

const arrived = [
  ...BASE,
  record("player", "b", { name: "Guest", user_id: null, is_anonymous: false }),
  record("play", "p", {
    game_id: "g",
    place_id: null,
    played_on: "2026-01-01",
    ignored: false,
    players: [
      { id: "s1", player_id: "a", score_total: 7, winner: false },
      { id: "s2", player_id: "b", score_total: 9, winner: true },
    ],
    expansions: [],
    cells: [],
  }),
];

const figures = (records: Stored[], queue: Queued[]) => {
  const copy = snapshot(records, queue);
  return [statistics.overview(copy, {}), statistics.game(copy, copy.games.get("g")!, {})];
};

describe("the queue over the copy", () => {
  it("counts as it will once it has arrived", () => {
    expect(figures(BASE, [GUEST, PLAY])).toEqual(figures(arrived, []));
  });

  it("gives a waiting play the server's form", () => {
    const play = snapshot(BASE, [GUEST, PLAY]).byId.get("p")!;
    expect(play).toMatchObject({
      waiting: true,
      version: 0,
      started_at: "2026-01-01T09:00:00Z",
      finished_at: "2026-01-01T10:00:00Z",
      manual_winner: false,
    });
    expect(play.entered_at).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
    expect(play.players.map((seat) => [seat.id, seat.score_total])).toEqual([
      ["p:0", 7],
      ["p:1", 9],
    ]);
    const past = entry("play", "q", { ...sent, started_at: undefined });
    expect(snapshot(BASE, [past]).byId.get("q")!.finished_at).toBeNull();
  });

  it("leaves out a refused play, and keeps a refused record", () => {
    const copy = snapshot(BASE, [
      entry("player", "b", { name: "Guest" }, "refused"),
      entry("play", "p", sent, "refused"),
    ]);
    expect(copy.players.has("b")).toBe(true);
    expect(copy.plays).toEqual([]);
  });

  it("does not add again what the copy knows, also as deleted", () => {
    const gone = record("play", "p", null);
    expect(snapshot([...BASE, gone], [PLAY]).plays).toEqual([]);
    const twice = snapshot(arrived, [GUEST, entry("play", "p", sent, "sent")]);
    expect(twice.plays).toHaveLength(1);
    expect(twice.plays[0]!.waiting).toBeUndefined();
  });

  it("follows a login that has its player already", () => {
    const mine = entry("player", "z", { name: "Me", user_id: "u1" });
    const play = entry("play", "p", { ...sent, players: [{ player_id: "z" }] });
    const copy = snapshot(BASE, [mine, play]);
    expect(copy.players.has("z")).toBe(false);
    expect(copy.byId.get("p")!.players[0]!.player_id).toBe("a");
  });

  it("leaves a binned play that a join rewrote in the bin", () => {
    const binned = record("play", "x", { deleted_at: "2026-01-01T00:00:00Z" });
    expect(snapshot([...BASE, binned], []).plays).toEqual([]);
  });
});
