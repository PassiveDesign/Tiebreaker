// @vitest-environment jsdom
// A refused change: both values in words, and the three choices.
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, ApiError } from "../src/api/client";
import { StaleDialog, words } from "../src/parts/StaleDialog";
import { EditPlay } from "../src/screens/EditPlay";
import { drawing } from "./drawn";
import { records, reply } from "./sample";

vi.mock("../src/session", () => ({ useSession: () => ({ user: { id: "u1" }, users: [] }) }));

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

afterEach(() => {
  page.done();
  vi.restoreAllMocks();
});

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

describe("Use mine", () => {
  const press = async (words: string) => {
    const found = [...page.box.querySelectorAll("button")].find((b) => b.textContent === words)!;
    await act(async () => found.click());
  };

  it("sends a seat the other person removed as a new one", async () => {
    vi.spyOn(api, "get").mockImplementation(async (path: string) =>
      path === "/records" ? (records as never) : (reply as never),
    );
    const theirs = { ...reply, play: { ...reply.play, version: 4 } };
    theirs.play.players = [reply.play.players[0]!];
    const put = vi
      .spyOn(api, "put")
      .mockRejectedValueOnce(
        new ApiError(409, "stale_version", "Changed", [], { current: theirs, conflicts: [] }),
      )
      .mockResolvedValue({} as never);
    await page.draw(createElement(EditPlay, { id: "y1" }));
    await press("Save");
    await press("Use mine");
    const body = put.mock.calls[1]![1] as { version: number; players: { seat_id: unknown }[] };
    expect(body.version).toBe(4);
    expect(body.players.map((seat) => seat.seat_id)).toEqual(["s1", null]);
  });

  it("keeps the other's cells and score for a seat on a sheet nobody here touched", async () => {
    const layout = { format: 1, lang: null, score_type: null, sections: [] };
    const sheet = {
      sheet_id: "s",
      version_id: "v",
      name: "S",
      number: 1,
      is_latest: true,
      layout,
      expansion_bgg_ids: [],
    };
    const opened = { ...reply, sheet };
    vi.spyOn(api, "get").mockImplementation(async (path: string) =>
      path === "/records" ? (records as never) : (opened as never),
    );
    const players = reply.play.players.map((seat) => ({ ...seat, score_text: "50" }));
    const theirs = { ...opened, play: { ...reply.play, version: 4, players } };
    const put = vi
      .spyOn(api, "put")
      .mockRejectedValueOnce(
        new ApiError(409, "stale_version", "Changed", [], { current: theirs, conflicts: [] }),
      )
      .mockResolvedValue({} as never);
    await page.draw(createElement(EditPlay, { id: "y1" }));
    await press("Save");
    await press("Use mine");
    const body = put.mock.calls[1]![1] as { players: Record<string, unknown>[] };
    expect(body.players.map((seat) => [seat.score_text, "cells" in seat])).toEqual([
      ["50", false],
      ["50", false],
    ]);
  });
});
