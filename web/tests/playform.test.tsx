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
  recorded,
  scoreOf,
  withCells,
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

const blankRow = {
  labels: {},
  type: "number" as const,
  value: null,
  negative: false,
  repeatable: false,
  is_extra: false,
  color: null,
  text_color: null,
  show_with_expansions: [],
  min_players: null,
  max_players: null,
};

describe("correcting a play scored on a sheet", () => {
  const line = { ...blankRow, label: "A" };
  const sheet = {
    sheet_id: "s",
    version_id: "v",
    name: "S",
    number: 1,
    is_latest: true,
    expansion_bgg_ids: [],
    layout: {
      format: 1 as const,
      lang: null,
      score_type: null,
      sections: [
        {
          kind: "group" as const,
          label: "",
          max_repeat: null,
          has_subtotal: false,
          hide_label: false,
          is_extra: false,
          rows: [line, { ...line, label: "B" }],
        },
      ],
    },
  };
  const cell = (play_player_id: string, address: string, value_text: string) => ({
    play_player_id,
    source_key: null,
    cell: address,
    value_text,
    value_total: null,
  });
  // One seat recorded as a sum, one as a number its cells do not give.
  const opened = {
    ...reply,
    sheet,
    play: {
      ...reply.play,
      sheet_version_id: "v",
      cells: [cell("s1", "0.0.0.0", "27"), cell("s2", "0.0.0.0", "27")],
      players: [
        { ...reply.play.players[0]!, score_text: "23+4" },
        { ...reply.play.players[1]!, score_text: "30" },
      ],
    },
  };
  const bodyOf = (draft: PlayDraft) => correctionBody(3, draft, records.games[0]!);
  const sent = (draft: PlayDraft) =>
    bodyOf(draft).players.map((seat) => [seat.score_text, "cells" in seat]);

  it("sends no cells when only the notes are corrected", () => {
    const draft = { ...draftOf(opened), comments: "A note" };
    expect(sent(draft)).toEqual([
      ["23+4", false],
      ["30", false],
    ]);
    expect(recorded(draft, draft.seats[1]!)).toBe("Recorded as 30; the sheet adds up to 27");
    expect(recorded(draft, draft.seats[0]!)).toBe("");
  });

  it("sends the cells of the seat that changed, and shows its new total", () => {
    const draft = draftOf(opened);
    const changed = withCells(draft, [{ seat: "s1", address: "0.0.1.0", text: "2" }]);
    expect(scoreOf(changed, changed.seats[0]!)).toBe("29");
    expect(sent(changed)).toEqual([
      ["29", true],
      ["30", false],
    ]);
    expect(changed.seats[0]!.score).toBe("23+4");
    const back = withCells(changed, [{ seat: "s1", address: "0.0.1.0", text: "" }]);
    expect(sent(back)).toEqual(sent(draft));
  });
});
