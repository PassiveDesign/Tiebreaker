// @vitest-environment jsdom
// Scoring on a sheet: each kind of line, repeats, conditions, subtotals and hidden totals.
import { act, createElement, useState } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Layout, SheetRow, SheetSection } from "../src/api/types";
import { emptyDraft, newSeat, scoreOf, type PlayDraft } from "../src/lib/playform";
import { SheetScoring } from "../src/parts/SheetScoring";
import { drawing, typeInto } from "./drawn";
import { records } from "./sample";

const row = (label: string, more: Partial<SheetRow> = {}): SheetRow => ({
  label,
  labels: {},
  type: "number",
  value: null,
  negative: false,
  repeatable: false,
  is_extra: false,
  color: null,
  text_color: null,
  show_with_expansions: [],
  min_players: null,
  max_players: null,
  ...more,
});

const section = (rows: SheetRow[], more: Partial<SheetSection> = {}): SheetSection => ({
  kind: "group",
  label: "",
  max_repeat: null,
  has_subtotal: false,
  hide_label: false,
  is_extra: false,
  rows,
  ...more,
});

const layout: Layout = {
  format: 1,
  lang: null,
  score_type: null,
  sections: [
    section(
      [
        row("Coins", { repeatable: true }),
        row("Penalty", { negative: true }),
        row("Bonus", { type: "checkbox", value: "3" }),
        row("Longest", { type: "radio", value: "5" }),
        row("Crowd", { min_players: 3 }),
        row("More", { show_with_games: ["x1"] }),
      ],
      { label: "Main", has_subtotal: true },
    ),
    section([row("Points")], { kind: "round", label: "Round", max_repeat: 2 }),
  ],
};

const first: PlayDraft = {
  ...emptyDraft(),
  game_id: "g1",
  sheet: { sheet_id: "s", version_id: "v", name: "S", layout },
  seats: [newSeat("p1", "One"), newSeat("p2", "Two")],
};

let page: ReturnType<typeof drawing>;
let now: PlayDraft;

function Held({ hidden = false }: { hidden?: boolean }) {
  const [draft, setDraft] = useState(first);
  now = draft;
  return createElement(SheetScoring, {
    draft,
    games: records.games,
    hidden,
    onChange: setDraft,
  });
}

beforeEach(() => {
  page = drawing();
});

afterEach(() => page.done());

const field = (label: string) =>
  page.box.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;
const click = async (target: HTMLElement) => act(async () => target.click());
const button = (words: string) =>
  [...page.box.querySelectorAll("button")].find((item) => item.textContent === words)!;
const scores = () => now.seats.map((seat) => scoreOf(now, seat));

describe("a sheet being scored", () => {
  it("adds up each kind of line", async () => {
    await page.draw(createElement(Held));
    await typeInto(field("Coins of One"), "4+6");
    await typeInto(field("Penalty of One"), "2");
    await click(field("Bonus of Two"));
    await click(field("Longest of One"));
    expect(scores()).toEqual(["13", "3"]);
    // The choice moves to the other, and pressed again belongs to nobody.
    await click(field("Longest of Two"));
    expect(scores()).toEqual(["8", "8"]);
    await click(field("Longest of Two"));
    expect(scores()).toEqual(["8", "3"]);
    expect(page.box.textContent).toContain("− counts against");
    expect(page.box.querySelector("dl")!.textContent).toBe("Subtotal of One8Subtotal of Two3");
  });

  it("takes the keys to each person, then the next line", async () => {
    await page.draw(createElement(Held));
    await act(async () => field("Coins of One").focus());
    await click(button("7"));
    await click(button("Next"));
    await click(button("8"));
    await click(button("Next"));
    await click(button("1"));
    expect(now.seats.map((seat) => seat.cells)).toEqual([
      { "0.0.0.0": "7", "0.0.1.0": "1" },
      { "0.0.0.0": "8" },
    ]);
  });

  it("adds and removes repeats, up to what the round allows", async () => {
    await page.draw(createElement(Held));
    await click(button("Add a line"));
    await typeInto(field("Coins (2) of One"), "2");
    expect(button("Remove the empty line")).toBeUndefined();
    await typeInto(field("Coins (2) of One"), "");
    await click(button("Remove the empty line"));
    expect(field("Coins (2) of One")).toBeNull();
    await click(button("Add a round"));
    expect(button("Add a round").disabled).toBe(true);
    await typeInto(field("Points, Round 2 of One"), "9");
    expect(scores()).toEqual(["9", ""]);
    await typeInto(field("Points, Round 2 of One"), "");
    await click(button("Remove the empty round"));
    expect(field("Points, Round 2 of One")).toBeNull();
    expect(now.repeats).toEqual({ "0.0.0": 1, "1": 1 });
  });

  it("shows a line only when its condition is met", async () => {
    await page.draw(createElement(Held));
    expect(field("Crowd of One")).toBeNull();
    expect(field("More of One")).toBeNull();
  });

  it("hides the subtotals with the totals", async () => {
    await page.draw(createElement(Held, { hidden: true }));
    await typeInto(field("Coins of One"), "4");
    expect(page.box.querySelector("dl")).toBeNull();
  });
});
