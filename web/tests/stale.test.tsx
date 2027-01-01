// @vitest-environment jsdom
// A refused change: both values in words, and the three choices.
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StaleDialog, words } from "../src/parts/StaleDialog";
import { drawing } from "./drawn";
import { records, reply } from "./sample";

let page: ReturnType<typeof drawing>;

beforeEach(() => {
  page = drawing();
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});

afterEach(() => page.done());

const stale = {
  conflicts: [{ field: "comments", current: "Theirs here", yours: null }],
  current: reply,
  deleted: false,
  useMine: vi.fn(),
};

describe("stale", () => {
  it("shows both values and offers both", async () => {
    await page.draw(
      createElement(StaleDialog, { stale, records, onKeep: () => {}, onClose: () => {} }),
    );
    expect(page.box.textContent).toContain("TheirsTheirs here");
    expect(page.box.textContent).toContain("Yoursnothing");
    const buttons = [...page.box.querySelectorAll("button")].map((one) => one.textContent);
    expect(buttons).toEqual(["Keep theirs", "Use mine", "Close"]);
  });

  it("says names and people in words", () => {
    const names = reply.names;
    expect(words("game_id", "g1", names)).toBe("Example Game");
    const seats = reply.play.players.map((seat) => ({ ...seat }));
    expect(words("players", seats, names)).toBe("One 7; Two 9 won");
  });
});
