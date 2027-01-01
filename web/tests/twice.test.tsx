// @vitest-environment jsdom
// Two plays that may be one game: both choices, what is said, a stale choice and offline.
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, ApiError } from "../src/api/client";
import type { Pair } from "../src/api/types";
import { link } from "../src/local/link";
import { ToastProvider } from "../src/parts/Toast";
import { Twice } from "../src/screens/Twice";
import { drawing } from "./drawn";
import { reply } from "./sample";

vi.mock("../src/session", () => {
  const users = [{ id: "u1", display_name: "First" }];
  return { useSession: () => ({ user: users[0], users }) };
});

const other = {
  ...reply,
  play: {
    ...reply.play,
    id: "y2",
    version: 5,
    players: reply.play.players.map((seat) =>
      seat.player_id === "p2" ? { ...seat, player_id: "p9" } : seat,
    ),
  },
  names: { ...reply.names, players: { p1: "One", p9: "Two" } },
};
const pair: Pair = {
  id: "f1",
  version: 2,
  plays: [
    { ...reply, recorded_by: "u1" },
    { ...other, recorded_by: null },
  ],
};

let page: ReturnType<typeof drawing>;

beforeEach(async () => {
  page = drawing();
  vi.spyOn(api, "get").mockResolvedValue({ pairs: [pair] } as never);
  await page.draw(createElement(ToastProvider, null, createElement(Twice)));
});

afterEach(() => {
  page.done();
  vi.restoreAllMocks();
  link.reset();
});

const buttons = (words: string) =>
  [...document.querySelectorAll("button")].filter((item) => item.textContent === words);
const press = async (words: string, at = 0) => act(async () => buttons(words)[at]!.click());

describe("two plays", () => {
  it("shows both side by side, and what exists twice", () => {
    const text = page.box.textContent!;
    expect(text).toContain("Recorded byFirst");
    expect(text).toContain("Recorded bySomebody");
    expect(text).toContain("The other goes to the bin for 30 days.");
    expect(text).toContain("Two: there are two records of this.");
    expect(page.box.querySelector('a[href="/records"]')).not.toBeNull();
    expect(page.box.querySelectorAll('[role="group"]')).toHaveLength(2);
  });

  it("keeps both", async () => {
    const post = vi.spyOn(api, "post").mockResolvedValue({} as never);
    await press("Keep both: two games");
    expect(post).toHaveBeenCalledWith("/duplicates/f1", { version: 2, keep: "both" });
  });

  it("keeps one, and brings the other back on Undo", async () => {
    const post = vi.spyOn(api, "post").mockResolvedValue({} as never);
    await press("Keep this one", 0);
    expect(post).toHaveBeenCalledWith("/duplicates/f1", {
      version: 2,
      keep: "y1",
      other_version: 5,
    });
    await press("Undo");
    expect(post).toHaveBeenLastCalledWith("/bin/y2/restore");
  });

  it("says when somebody chose first", async () => {
    vi.spyOn(api, "post").mockRejectedValue(new ApiError(409, "stale_version", "x"));
    await press("Keep both: two games");
    expect(page.box.textContent).toContain("Somebody changed this first. Look again.");
  });

  it("cannot be chosen offline", async () => {
    await act(async () => link.set("offline"));
    for (const words of ["Keep this one", "Keep both: two games"]) {
      for (const button of buttons(words)) expect(button.disabled).toBe(true);
    }
    expect(page.box.textContent).toContain("Needs a connection");
  });
});
