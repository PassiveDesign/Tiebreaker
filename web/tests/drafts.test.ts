// @vitest-environment jsdom
// Games in progress: they survive, move over from version 0.2.0, and nothing unreadable is lost.
import "fake-indexeddb/auto";

import { afterEach, describe, expect, it, vi } from "vitest";

import { emptyDraft, newSeat } from "../src/lib/playform";
import { closeCopy } from "../src/local/copy";
import { discard, elapsed, forgetMemory, games, keep, minutes, type Game } from "../src/play/drafts";

const KEY = "tiebreaker.games.v1.u1";

const made = (id: string, started_at = 1): Game => ({
  id,
  draft: { ...emptyDraft(), game_id: "g1", seats: [newSeat("p1", "One")] },
  timer: { since: null, sum: 0 },
  hidden: false,
  started_at,
});

const ids = async (user = "u1") => (await games(user)).games.map((game) => game.id);

/** As after the app was closed and opened. */
async function again(): Promise<void> {
  await closeCopy();
  forgetMemory();
}

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  await again();
  indexedDB.deleteDatabase("tiebreaker");
});

describe("games in progress", () => {
  it("are there after a new load, for their own person only", async () => {
    expect(await keep("u1", made("a"))).toBe(true);
    await keep("u1", made("b", 2));
    await keep("u1", { ...made("a"), hidden: true });
    await again();
    expect((await games("u1")).games.map((game) => [game.id, game.hidden])).toEqual([
      ["a", true],
      ["b", false],
    ]);
    expect(await ids("u2")).toEqual([]);
    await discard("u1", "a");
    expect(await ids()).toEqual(["b"]);
  });

  it("are stored in the order of the writes", async () => {
    for (let score = 1; score <= 20; score++) {
      const game = made("a");
      game.draft.seats[0]!.score = String(score);
      void keep("u1", game);
    }
    expect((await games("u1")).games[0]!.draft.seats[0]!.score).toBe("20");
  });

  it("move over from version 0.2.0", async () => {
    localStorage.setItem(KEY, JSON.stringify([made("a"), made("b", 2)]));
    expect(await ids()).toEqual(["a", "b"]);
    expect(localStorage.getItem(KEY)).toBeNull();
    await again();
    expect(await ids()).toEqual(["a", "b"]);
  });

  it("survive a move that was interrupted before the old key went", async () => {
    localStorage.setItem(KEY, JSON.stringify([made("a")]));
    const remove = vi.spyOn(Storage.prototype, "removeItem").mockImplementationOnce(() => {
      throw new Error("closed");
    });
    expect(await ids()).toEqual(["a"]);
    expect(remove).toHaveBeenCalled();
    expect(localStorage.getItem(KEY)).not.toBeNull();
    // The one in the database is newer and is not overwritten.
    await keep("u1", { ...made("a"), hidden: true });
    expect((await games("u1")).games.map((game) => game.hidden)).toEqual([true]);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("keep and list what cannot be read, until it is discarded", async () => {
    const newer = made("n");
    newer.draft.sheet = { sheet_id: "s", version_id: "v", name: "S", layout: { format: 9 } as never };
    localStorage.setItem(KEY, JSON.stringify([null, { id: "x" }, newer, made("a")]));
    const found = await games("u1");
    expect(found.games.map((game) => game.id)).toEqual(["a"]);
    expect(found.unreadable.map((game) => game.id).sort()).toEqual(["n", "v1-u1-0", "x"]);
    await again();
    expect((await games("u1")).unreadable).toHaveLength(3);
    await discard("u1", "x");
    expect((await games("u1")).unreadable).toHaveLength(2);
  });

  it("stay in memory when storage is refused, and say so", async () => {
    vi.stubGlobal("indexedDB", undefined);
    expect(await keep("u1", made("a"))).toBe(false);
    expect(await ids()).toEqual(["a"]);
  });

  it("count time from a start and a sum", () => {
    expect(elapsed({ since: 1000, sum: 500 }, 3000)).toBe(2500);
    expect(minutes({ since: null, sum: 125_000 }, 0)).toBe(2);
    expect(minutes({ since: 0, sum: 60_000 }, 60_000)).toBe(2);
  });
});
