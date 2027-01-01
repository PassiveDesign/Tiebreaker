// @vitest-environment jsdom
// Games in progress: they survive, a damaged one is passed over, and refused storage is said.
import { afterEach, describe, expect, it, vi } from "vitest";

import { emptyDraft, newSeat } from "../src/lib/playform";
import { discard, elapsed, forgetMemory, games, keep, minutes, type Game } from "../src/play/drafts";

const made = (id: string): Game => ({
  id,
  draft: { ...emptyDraft(), game_id: "g1", seats: [newSeat("p1", "One")] },
  timer: { since: null, sum: 0 },
  hidden: false,
  started_at: 1,
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  forgetMemory();
});

describe("games in progress", () => {
  it("are there after a new load, for their own person only", () => {
    expect(keep("u1", made("a"))).toBe(true);
    keep("u1", made("b"));
    keep("u1", { ...made("a"), hidden: true });
    forgetMemory();
    expect(games("u1").map((game) => [game.id, game.hidden])).toEqual([
      ["a", true],
      ["b", false],
    ]);
    expect(games("u2")).toEqual([]);
    discard("u1", "a");
    expect(games("u1").map((game) => game.id)).toEqual(["b"]);
  });

  it("pass over what is damaged", () => {
    const key = "tiebreaker.games.v1.u1";
    localStorage.setItem(key, JSON.stringify([null, { id: "x" }, made("a")]));
    expect(games("u1").map((game) => game.id)).toEqual(["a"]);
    localStorage.setItem(key, "{not json");
    expect(games("u1")).toEqual([]);
  });

  it("stay in memory when storage is refused, and say so", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("full");
    });
    expect(keep("u1", made("a"))).toBe(false);
    expect(games("u1").map((game) => game.id)).toEqual(["a"]);
  });

  it("count time from a start and a sum", () => {
    expect(elapsed({ since: 1000, sum: 500 }, 3000)).toBe(2500);
    expect(minutes({ since: null, sum: 125_000 }, 0)).toBe(2);
    expect(minutes({ since: 0, sum: 60_000 }, 60_000)).toBe(2);
  });
});
