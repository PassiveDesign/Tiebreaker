// The colours of imported lines, and text that can be read on them.
import { describe, expect, it } from "vitest";

import { chip, contrast, readColour } from "../src/lib/colours";

describe("colours", () => {
  it("reads the two hex forms, with or without #", () => {
    for (const [text, colour] of [
      ["#abc", "#aabbcc"],
      ["ABC", "#aabbcc"],
      ["#1b7f4d", "#1b7f4d"],
      [" AA3311 ", "#aa3311"],
    ]) {
      expect(readColour(text)).toBe(colour);
    }
    for (const text of [null, "", "#12345", "red", "#1234567", "#ggg"]) {
      expect(readColour(text)).toBeNull();
    }
  });

  it("keeps a readable pair and replaces one that is not", () => {
    expect(chip("#1b7f4d", "#ffffff")).toEqual({ background: "#1b7f4d", color: "#ffffff" });
    expect(chip("#ffff00", "#ffffff")).toEqual({ background: "#ffff00", color: "#000000" });
    expect(chip("#000080", null)).toEqual({ background: "#000080", color: "#ffffff" });
    expect(chip("nothing", "#000000")).toBeNull();
    for (const background of ["#777777", "#888888", "#ff0000", "#0000ff", "#00ff00"]) {
      const found = chip(background, null)!;
      expect(contrast(found.background, found.color)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
