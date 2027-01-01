import { describe, expect, it } from "vitest";

import type { HistoryItem } from "../src/api/types";
import { chosen, peopleWords } from "../src/screens/History";

const item: HistoryItem = {
  id: "y1",
  version: 1,
  played_on: "2025-05-01",
  game_id: "g1",
  game: "Example Game",
  place: null,
  ignored: false,
  online: false,
  cooperative: false,
  player_count: 2,
  expansions: [],
  has_notes: false,
  players: [
    { name: "One", score_text: "3+4", winner: true },
    { name: "Two", score_text: null, winner: false },
  ],
};

describe("history", () => {
  it("says who won in words, with totals", () => {
    expect(peopleWords(item)).toBe("One 7 won, Two");
    expect(peopleWords({ ...item, cooperative: true })).toBe("Won together: One 7, Two");
    const lost = item.players.map((seat) => ({ ...seat, winner: false }));
    expect(peopleWords({ ...item, cooperative: true, players: lost })).toContain("Lost together");
  });

  it("keeps the filters in the address", () => {
    const query = new URLSearchParams("q=a&year=2025");
    expect(chosen(query, "game_id", "g1")).toBe("/history?q=a&year=2025&game_id=g1");
    expect(chosen(query, "q", "")).toBe("/history?year=2025");
    expect(chosen(new URLSearchParams("q=a"), "q", "")).toBe("/history");
  });
});
