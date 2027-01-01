// @vitest-environment jsdom
// A past play goes through the queue; a refused live game opened again keeps its times.
import "fake-indexeddb/auto";

import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, ApiError } from "../src/api/client";
import { emptyDraft, forSheet, newSeat } from "../src/lib/playform";
import { closeCopy, database } from "../src/local/copy";
import { link } from "../src/local/link";
import { queued } from "../src/local/queue";
import { forgetMemory, games, keep } from "../src/play/drafts";
import { navigate } from "../src/router";
import { PastPlay } from "../src/screens/PastPlay";
import { drawing, typeInto } from "./drawn";
import { records } from "./sample";

vi.mock("../src/session", () => ({ useSession: () => ({ user: { id: "u1" }, users: [] }) }));

let page: ReturnType<typeof drawing>;

const LIVE = {
  id: "y9",
  draft: {
    ...emptyDraft(),
    game_id: "g1",
    played_on: "2026-01-01",
    seats: [{ ...newSeat("p1", "One"), score: "5" }],
  },
  timer: { since: null, sum: 0 },
  hidden: false,
  started_at: Date.parse("2026-01-01T09:00:00Z"),
  finished_at: Date.parse("2026-01-01T10:00:00Z"),
};

beforeEach(() => {
  page = drawing();
  vi.spyOn(api, "get").mockResolvedValue(records as never);
  vi.spyOn(api, "fetch").mockRejectedValue(new ApiError(0, "offline", "Could not reach it"));
});

afterEach(async () => {
  page.done();
  vi.restoreAllMocks();
  navigate("/", { replace: true });
  forgetMemory();
  link.reset();
  await closeCopy();
  indexedDB.deleteDatabase("tiebreaker");
});

const until = (check: () => unknown) =>
  vi.waitFor(async () => {
    await act(async () => new Promise((done) => setImmediate(done)));
    await check();
  });

async function record(): Promise<Record<string, unknown>> {
  await until(() => expect(page.box.querySelector("form")).not.toBeNull());
  const submit = page.box.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  await act(async () => submit.click());
  const db = (await database())!;
  await until(async () => expect(await queued(db)).toHaveLength(1));
  return (await queued(db))[0]!.data;
}

describe("a past play", () => {
  it("sends both times of a live game that was opened again", async () => {
    await keep("u1", LIVE);
    navigate("/past?game=y9");
    await page.draw(createElement(PastPlay));
    const body = await record();
    expect(body).toMatchObject({
      id: "y9",
      started_at: "2026-01-01T09:00:00.000Z",
      entered_at: "2026-01-01T10:00:00.000Z",
    });
    await until(async () => expect((await games("u1")).games).toEqual([]));
  });

  it("has no time of beginning otherwise", async () => {
    await keep("u1", { ...LIVE, past: true });
    navigate("/past?game=y9");
    await page.draw(createElement(PastPlay));
    const body = await record();
    expect(body).not.toHaveProperty("started_at");
    expect(Date.parse(body.entered_at as string)).toBeGreaterThan(LIVE.finished_at);
  });
});

const line = (label: string) => ({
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
});

const sheet = (id: string, name: string, labels: string[], is_usual = false) => ({
  id,
  name,
  game_id: "g1",
  is_usual,
  versions: [
    {
      id: `${id}-v1`,
      number: 1,
      layout: {
        format: 1,
        lang: null,
        score_type: null,
        sections: [
          {
            kind: "group",
            label: "",
            max_repeat: null,
            has_subtotal: false,
            hide_label: true,
            is_extra: false,
            rows: labels.map(line),
          },
        ],
      },
    },
  ],
});

/** The radio button or checkbox with these words beside it. */
const option = (words: string) =>
  [...page.box.querySelectorAll("label")]
    .find((label) => label.textContent?.startsWith(words))!
    .querySelector("input")!;

const cells = () => [...page.box.querySelectorAll<HTMLInputElement>(".sheet-line input")];

describe("another sheet for a past play", () => {
  beforeEach(() => {
    const sheets = [
      sheet("long", "Long", ["Coins", "Cards", "Birds"], true),
      sheet("short", "Short", ["Eggs"]),
    ];
    vi.mocked(api.get).mockImplementation(async (path) =>
      path.startsWith("/sheets") ? ({ sheets } as never) : (records as never),
    );
  });

  async function filled() {
    await keep("u1", { ...LIVE, past: true, draft: { ...LIVE.draft, seats: [newSeat("p1", "One")] } });
    navigate("/past?game=y9");
    await page.draw(createElement(PastPlay));
    await until(() => expect(cells()).toHaveLength(3));
    for (const [at, value] of ["10", "20", "30"].entries()) await typeInto(cells()[at]!, value);
    expect(page.box.querySelector("output")!.textContent).toBe("Total 60");
  }

  const choose = (words: string) => act(async () => option(words).click());

  it.each([
    ["straight", ["Short"]],
    ["through a plain total", ["Plain total", "Short"]],
  ])("takes no cell of the first one, %s", async (_, choices) => {
    await filled();
    for (const words of choices) await choose(words);
    expect(cells().map((cell) => cell.value)).toEqual([""]);
    expect(page.box.querySelector("output")!.textContent).toBe("Total –");
    expect(await record()).toMatchObject({
      sheet_version_id: "short-v1",
      sheet_repeats: {},
      players: [{ score_text: null, cells: {} }],
    });
  });

  it("keeps the cells when the sheet in use is chosen again", async () => {
    await filled();
    await choose("Long");
    expect(cells().map((cell) => cell.value)).toEqual(["10", "20", "30"]);
  });
});

describe("the sheet of a draft", () => {
  const first = { sheet_id: "a", version_id: "a1", name: "A", layout: {} as never };
  const draft = {
    ...emptyDraft(),
    sheet: first,
    repeats: { "0": 2 },
    seats: [{ ...newSeat("p1", "One"), cells: { "0.0.0.0": "1" } }],
  };

  it("takes its repeats and cells with it when another takes its place", () => {
    for (const other of [null, { ...first, sheet_id: "b", version_id: "b1" }]) {
      const next = forSheet(draft, other);
      expect(next.sheet).toBe(other);
      expect(next).not.toHaveProperty("repeats");
      expect(next.seats[0]).not.toHaveProperty("cells");
    }
  });

  it("keeps them while it stays", () => {
    expect(forSheet(draft, { ...first })).toMatchObject({
      repeats: { "0": 2 },
      seats: [{ cells: { "0.0.0.0": "1" } }],
    });
  });
});
