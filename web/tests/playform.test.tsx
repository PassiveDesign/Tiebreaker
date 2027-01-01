// @vitest-environment jsdom
// The form of a play: co-operative games, and winners that are not moved.
import { act, createElement, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PlayForm } from "../src/forms/PlayForm";
import {
  correctionBody,
  draftOf,
  emptyDraft,
  newBody,
  newSeat,
  type PlayDraft,
} from "../src/lib/playform";
import { drawing, typeInto } from "./drawn";
import { records, reply } from "./sample";

vi.mock("../src/session", () => ({ useSession: () => ({ users: [] }) }));

let page: ReturnType<typeof drawing>;
let now: PlayDraft;

beforeEach(() => {
  page = drawing();
});

afterEach(() => page.done());

function Held({ first, fresh, save }: { first: PlayDraft; fresh: boolean; save: () => void }) {
  const [draft, setDraft] = useState(first);
  now = draft;
  return createElement(PlayForm, {
    draft,
    onChange: setDraft,
    records,
    reload: () => {},
    fresh,
    busy: false,
    problem: "",
    action: "Save",
    onSave: save,
  });
}

const press = async (words: string) => {
  const found = [...page.box.querySelectorAll("label, button")].find(
    (one) => one.textContent === words,
  )!;
  const target = found.querySelector("input") ?? (found as HTMLElement);
  await act(async () => target.click());
};

const two = (game_id: string): PlayDraft => ({
  ...emptyDraft(),
  game_id,
  seats: [newSeat("p1", "One"), newSeat("p2", "Two")],
});

describe("play form", () => {
  const won = (body: { players: object[] }) =>
    body.players.map((seat) => "winner" in seat && seat.winner);
  it("asks whether everybody won a co-operative game", async () => {
    const save = vi.fn();
    await page.draw(createElement(Held, { first: two("g2"), fresh: true, save }));
    await press("Save");
    expect(save).not.toHaveBeenCalled();
    expect(page.box.querySelector('[role="alert"]')?.textContent).toBe("Say whether everybody won");
    await press("Everybody won");
    await press("Save");
    expect(save).toHaveBeenCalled();
    const body = newBody("id", now, records.games[1]!, { entered: 0 });
    expect(body.players.map((seat) => "winner" in seat && seat.winner)).toEqual([true, true]);
  });

  it("sends the winners of a new play as they are shown", async () => {
    await page.draw(createElement(Held, { first: two("g1"), fresh: true, save: () => {} }));
    const scores = [...page.box.querySelectorAll<HTMLInputElement>('input[type="text"]')];
    await typeInto(scores[0]!, "3+4");
    expect(page.box.textContent).toContain("By the scores: One");
    expect(won(newBody("id", now, records.games[0]!, { entered: 0 }))).toEqual([true, false]);
    await press("Two won");
    const body = newBody("id", now, records.games[0]!, { entered: 0 });
    expect(body.players.map((seat) => "winner" in seat && seat.winner)).toEqual([true, true]);
  });

  it("never moves a recorded winner when correcting", async () => {
    await page.draw(createElement(Held, { first: draftOf(reply), fresh: false, save: () => {} }));
    const first = page.box.querySelector<HTMLInputElement>('input[type="text"]')!;
    await typeInto(first, "100");
    expect(page.box.textContent).toContain("By the scores: One");
    const body = correctionBody(3, now);
    expect(body.players.map((seat) => [seat.seat_id, seat.winner])).toEqual([
      ["s1", false],
      ["s2", true],
    ]);
    expect(body.winner_note).toBe("more coins");
  });

  /** A recorded co-operative play, with these marks. */
  const recorded = (...marks: boolean[]): PlayDraft => ({
    ...two("g2"),
    together: marks.some(Boolean),
    chosen: true,
    seats: marks.map((winner, at) => ({
      ...newSeat(`p${at + 1}`, ["One", "Two"][at]!),
      seat_id: `s${at + 1}`,
      winner,
    })),
  });
  const add = async (name: string) => {
    await act(async () =>
      page.box.querySelector<HTMLInputElement>('[aria-label="Add a person"]')?.focus(),
    );
    await press(name);
  };

  it("counts somebody added to a won co-operative play as a winner", async () => {
    const first = recorded(true);
    await page.draw(createElement(Held, { first, fresh: false, save: () => {} }));
    await add("Two");
    expect(won(correctionBody(1, now, records.games[1]!))).toEqual([true, true]);
  });

  it("counts somebody added after Everybody won, in a past play", async () => {
    const first = { ...two("g2"), seats: [newSeat("p1", "One")] };
    await page.draw(createElement(Held, { first, fresh: true, save: () => {} }));
    await press("Everybody won");
    await add("Two");
    expect(won(newBody("id", now, records.games[1]!, { entered: 0 }))).toEqual([true, true]);
  });

  it("leaves a mixed co-operative play as recorded until the result changes", async () => {
    const first = recorded(true, false);
    await page.draw(createElement(Held, { first, fresh: false, save: () => {} }));
    expect(won(correctionBody(1, now, records.games[1]!))).toEqual([true, false]);
    // Without its only winner it would say lost, while the form says won.
    await press("Remove One");
    expect(won(correctionBody(1, now, records.games[1]!))).toEqual([true]);
    await press("Everybody lost");
    expect(won(correctionBody(1, now, records.games[1]!))).toEqual([false]);
  });
});
