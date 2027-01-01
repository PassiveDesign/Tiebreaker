import { describe, expect, it } from "vitest";

import { parse } from "../src/lib/scores";
import cases from "./cases/scores.json";

describe("scores, held to the server's cases", () => {
  it("has no score for blank text, never 0", () => {
    for (const text of cases.blank) {
      expect(parse(text)).toEqual({ text: null, total: null, terms: 0, openEnded: false });
    }
  });

  it("adds sums", () => {
    for (const [text, total, terms, openEnded] of cases.sums) {
      expect(parse(text as string)).toEqual({ text, total, terms, openEnded });
    }
  });

  it("keeps anything else without a total", () => {
    for (const text of cases.no_total) {
      expect(parse(text)).toMatchObject({ text, total: null });
    }
  });

  it("counts the longest score", () => {
    expect(parse(cases.longest[0] as string).total).toBe(cases.longest[1]);
  });
});
