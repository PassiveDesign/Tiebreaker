import { describe, expect, it } from "vitest";

import { suggestWinners, type Rule } from "../src/lib/winners";
import cases from "./cases/winners.json";

describe("winners, held to the server's cases", () => {
  it("suggests as the server does", () => {
    for (const [rule, entries, expected] of cases as unknown as [
      Rule,
      [number | null, string | null][],
      number[] | null,
    ][]) {
      const seats = entries.map(([total, team]) => ({ total, team }));
      expect(suggestWinners(rule, seats)).toEqual(expected);
    }
  });
});
