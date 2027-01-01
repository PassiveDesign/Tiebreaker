// @vitest-environment jsdom
// The preview: every state, nothing ticked, the exporter chosen, and what is sent.
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Preview } from "../src/api/types";
import { preselected, PreviewView } from "../src/screens/Import";
import { drawing } from "./drawn";
import { records } from "./sample";

vi.mock("../src/session", () => {
  const me = { id: "u9", display_name: "Me" };
  return { useSession: () => ({ user: me, users: [me] }) };
});

let page: ReturnType<typeof drawing>;

beforeEach(() => {
  page = drawing();
});

afterEach(() => page.done());

const states = { new: 1, same: 2, changed: 3, deleted_here: 4, unusable: 5 };
const preview: Preview = {
  digest: "d",
  counts: { game: states, player: states, place: states, play: states },
  players: [
    { uuid: "a", name: "Alpha", is_anonymous: false, plays: 2, is_exporter: true, user_id: null },
  ],
  changed: [
    {
      kind: "play",
      uuid: "y",
      label: "Example Game, 2025-01-01",
      edited_here: true,
      shown: [{ field: "Notes", old: "nothing", new: "Fun" }],
    },
  ],
  likely_duplicates: [],
  long_durations: [],
  unknown_players: [],
  without_winner: [{ uuid: "z", played_on: "2025-01-02", game: "Together", cooperative: true }],
  ignored: [],
  odd: [],
  left_out: { tags: 0 },
  deleted_objects: {},
};

describe("import", () => {
  it("shows the counts and sends only what is ticked", async () => {
    const send = vi.fn();
    await page.draw(createElement(PreviewView, { preview, records, busy: false, onImport: send }));
    const text = page.box.textContent;
    expect(text).toContain("Nothing has been changed yet");
    expect(text).toContain("Edited here since the last import.");
    expect(text).toContain("No winner (1)");
    expect(text).toContain("(co-operative)");
    expect(page.box.querySelector("tbody tr")?.textContent).toBe("Plays12345");
    const button = [...page.box.querySelectorAll("button")].at(-1)!;
    await act(async () => button.click());
    expect(send).toHaveBeenLastCalledWith({ u9: "a" }, []);
    await act(async () => page.box.querySelector<HTMLInputElement>('[type="checkbox"]')!.click());
    await act(async () => button.click());
    expect(send).toHaveBeenLastCalledWith({ u9: "a" }, [{ kind: "play", uuid: "y" }]);
  });

  it("preselects the exporter only for a login without a player", () => {
    expect(preselected(preview, "u9", ["u9"])).toEqual({ u9: "a" });
    expect(preselected(preview, "u9", [])).toEqual({});
  });
});
