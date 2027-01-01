// @vitest-environment jsdom
// The statistics pages: no rate, no scores, the left-out words and the filters kept in links.
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "../src/api/client";
import { withFilters } from "../src/parts/Figures";
import { GameStatistics } from "../src/screens/GameStatistics";
import { leftOut, Result } from "../src/screens/HeadToHead";
import { drawing } from "./drawn";
import { records } from "./sample";

let page: ReturnType<typeof drawing>;

beforeEach(() => {
  page = drawing();
});

afterEach(() => {
  page.done();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("statistics", () => {
  it("shows a dash without a rate or a score, and keeps the filters in links", async () => {
    window.history.replaceState(null, "", "/statistics/games/g1?year=2025");
    const get = vi.spyOn(api, "get").mockImplementation(
      async (path) =>
        (path === "/records"
          ? records
          : {
              game: { id: "g1", name: "Example Game" },
              plays: 1,
              last_played_on: "2025-05-01",
              best: null,
              average: null,
              people: [
                { player_id: "p1", name: "One", plays: 1, counted: 0, wins: 0, win_rate: null },
              ],
            }) as never,
    );
    await page.draw(createElement(GameStatistics, { id: "g1" }));
    const values = [...page.box.querySelectorAll("dd")].map((one) => one.textContent);
    expect(values.slice(2)).toEqual(["–", "–"]);
    expect(page.box.querySelector("tbody td:last-child")?.textContent).toBe("–");
    expect(page.box.querySelector("tbody a")?.getAttribute("href")).toBe(
      "/statistics/people/p1?year=2025",
    );
    expect(get.mock.calls.map((call) => call[0])).toContain("/statistics/games/g1?year=2025");
    expect(page.box.textContent).toContain("How this is counted");
  });

  it("says what is left out, also when that is everything", async () => {
    const who = { player_id: "p1", name: "One" };
    await page.draw(
      createElement(Result, {
        data: {
          a: who,
          b: { player_id: "p2", name: "Two" },
          counted: 0,
          a_wins: 0,
          b_wins: 0,
          shared: 0,
          neither: 0,
          without_winner: 0,
          co_operative_left_out: 3,
        },
      }),
    );
    expect(page.box.textContent).toContain("3 co-operative plays are left out.");
    expect(leftOut(1)).toBe("1 co-operative play is left out");
    expect(leftOut(0)).toBe("");
  });

  it("carries the year and place, and nothing else", () => {
    const query = new URLSearchParams("year=2025&place_id=c1&a=x");
    expect(withFilters("/statistics", query)).toBe("/statistics?year=2025&place_id=c1");
  });
});
