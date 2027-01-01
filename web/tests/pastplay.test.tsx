// @vitest-environment jsdom
// A past play goes through the queue; a refused live game opened again keeps its times.
import "fake-indexeddb/auto";

import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, ApiError } from "../src/api/client";
import { emptyDraft, newSeat } from "../src/lib/playform";
import { closeCopy, database } from "../src/local/copy";
import { link } from "../src/local/link";
import { queued } from "../src/local/queue";
import { forgetMemory, games, keep } from "../src/play/drafts";
import { navigate } from "../src/router";
import { PastPlay } from "../src/screens/PastPlay";
import { drawing } from "./drawn";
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
