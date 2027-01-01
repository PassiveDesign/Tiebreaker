import { describe, expect, it } from "vitest";

import { effectWords, type Effect } from "../src/screens/Records";

const effect: Effect = {
  plays: 2,
  as_expansion: 0,
  own_expansion: 1,
  sheets: 1,
  same_play: 0,
  two_logins: false,
  can_join: true,
};

describe("records", () => {
  it("says what a join does", () => {
    expect(effectWords(effect, "Old", "New")).toEqual([
      "2 plays will name New instead of Old.",
      "1 play will drop it as an expansion of itself.",
      "1 score sheet will move.",
    ]);
  });

  it("explains a refusal", () => {
    const together = effectWords({ ...effect, same_play: 3, can_join: false }, "One", "Two");
    expect(together[0]).toContain("in 3 plays together");
    const logins = effectWords({ ...effect, two_logins: true, can_join: false }, "One", "Two");
    expect(logins[0]).toContain("has a login");
    expect(effectWords({ ...effect, can_join: false }, "One", "Two")[0]).toContain("nameless");
  });
});
