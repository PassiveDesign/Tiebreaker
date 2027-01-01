// @vitest-environment jsdom
// The score screen: the pad, the total of a sum, the lead, hidden totals and the timer.
import "fake-indexeddb/auto";

import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, ApiError } from "../src/api/client";
import { closeCopy, database } from "../src/local/copy";
import { link } from "../src/local/link";
import { queued } from "../src/local/queue";
import { emptyDraft, newSeat } from "../src/lib/playform";
import { forgetMemory, games, keep, settled } from "../src/play/drafts";
import { Score } from "../src/screens/Score";
import { drawing, typeInto } from "./drawn";
import { records } from "./sample";

vi.mock("../src/session", () => ({ useSession: () => ({ user: { id: "u1" }, users: [] }) }));

let page: ReturnType<typeof drawing>;

beforeEach(async () => {
  // The database runs on real microtasks; only the clock is steered.
  vi.useFakeTimers({
    now: 1_000_000,
    toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"],
  });
  page = drawing();
  await keep("u1", {
    id: "y9",
    draft: { ...emptyDraft(), game_id: "g1", seats: [newSeat("p1", "One"), newSeat("p2", "Two")] },
    timer: { since: null, sum: 0 },
    hidden: false,
    started_at: 1,
  });
  vi.spyOn(api, "get").mockResolvedValue(records as never);
  await page.draw(createElement(Score, { id: "y9" }));
  await vi.waitFor(() => expect(page.box.querySelector(".seat")).not.toBeNull());
});

afterEach(async () => {
  page.done();
  vi.useRealTimers();
  vi.restoreAllMocks();
  await settled();
  localStorage.clear();
  forgetMemory();
  link.reset();
  await closeCopy();
  indexedDB.deleteDatabase("tiebreaker");
});

const held = async () => (await games("u1")).games;

const press = async (words: string) => {
  const found = [...page.box.querySelectorAll("button, label")].find(
    (one) => one.textContent === words || one.getAttribute("aria-label") === words,
  )!;
  const target = found.querySelector<HTMLElement>("input") ?? (found as HTMLElement);
  await act(async () => target.click());
};
const total = (name: string) =>
  page.box.querySelector(`[aria-label="Total of ${name}"]`)?.textContent;

describe("score", () => {
  it("adds up a sum from the pad and says who leads", async () => {
    await press("One");
    for (const key of ["2", "3", "+", "4"]) await press(key);
    expect(total("One")).toBe("27");
    await press("Next person");
    for (const key of ["3", "0"]) await press(key);
    expect(page.box.querySelector('[role="status"]')?.textContent).toBe("Leading: Two");
    await press("Delete the last character");
    expect(total("Two")).toBe("3");
    expect((await held())[0]!.draft.seats[0]!.score).toBe("23+4");
    await press("Hide totals");
    expect(total("One")).toBeUndefined();
    expect(page.box.textContent).not.toContain("Leading");
  });

  it("runs a timer that survives being drawn again", async () => {
    await press("Start the timer");
    await act(async () => vi.advanceTimersByTime(125_000));
    expect(page.box.querySelector('[role="timer"]')?.textContent).toBe("2:05");
    await press("Pause");
    await act(async () => vi.advanceTimersByTime(60_000));
    expect(page.box.querySelector('[role="timer"]')?.textContent).toBe("2:05");
    await press("Finish");
    expect((await held())[0]!.draft.duration).toBe("2");
  });

  const minutesTaken = () =>
    [...page.box.querySelectorAll("label")]
      .find((label) => label.textContent === "Minutes taken")!
      .control as HTMLInputElement;
  const play = async (minutes: number) => {
    await act(async () => vi.advanceTimersByTime(minutes * 60_000));
  };

  it("follows the timer at each Finish, until the minutes are typed", async () => {
    await press("Start the timer");
    await play(30);
    await press("Finish");
    expect(minutesTaken().value).toBe("30");
    await press("Back to the scores");
    await play(25);
    await press("Finish");
    expect(minutesTaken().value).toBe("55");
    await typeInto(minutesTaken(), "40");
    await press("Back to the scores");
    await play(5);
    await press("Finish");
    expect(minutesTaken().value).toBe("40");
    expect((await held())[0]!.draft.duration).toBe("40");
  });

  /** Let the database and React finish, until it is so. */
  const until = (check: () => unknown) =>
    vi.waitFor(async () => {
      await act(async () => new Promise((done) => setImmediate(done)));
      await check();
    });
  const ready = async () => {
    await press("Finish");
    await press("Save the play");
  };
  const result = (status: "added" | "refused", id = "y9") => ({
    results: [
      {
        id,
        status,
        code: status === "refused" ? "unknown_id" : null,
        message: status === "refused" ? "Somebody is gone" : null,
        errors: [],
        possible_duplicates: [],
      },
    ],
  });

  it("is kept in the queue, and gone from the games, when there is no server", async () => {
    vi.spyOn(api, "fetch").mockRejectedValue(new ApiError(0, "offline", "Could not reach it"));
    await press("One");
    await press("5");
    await ready();
    await until(async () => expect(await held()).toEqual([]));
    const [entry] = await queued((await database())!);
    expect(entry).toMatchObject({ id: "y9", type: "play", state: "waiting" });
    const body = entry!.data as { players: object[]; started_at: string; entered_at: string };
    expect(body.players).toMatchObject([
      { score_text: "5", winner: true },
      { score_text: null, winner: false },
    ]);
    expect(body.started_at).toBe("1970-01-01T00:00:00.001Z");
    expect(Date.parse(body.entered_at)).toBeGreaterThanOrEqual(1_000_000);
  });

  it("sends the winners as shown, also when the game's rule has changed since", async () => {
    vi.spyOn(api, "fetch").mockRejectedValue(new ApiError(0, "offline", "Could not reach it"));
    const lowest = { ...records.games[0]!, highest_wins: false };
    vi.mocked(api.get).mockResolvedValue({ ...records, games: [lowest] } as never);
    link.reset();
    await act(async () => link.bump());
    await press("One");
    await press("5");
    await press("Next person");
    await press("9");
    await press("Finish");
    expect(page.box.querySelector('[role="status"]')?.textContent).toBe("Leading: One");
    await press("Save the play");
    await until(async () => expect(await held()).toEqual([]));
    const [entry] = await queued((await database())!);
    expect((entry!.data as { players: object[] }).players).toMatchObject([
      { winner: true },
      { winner: false },
    ]);
  });

  it("stays a game, and says why, when the server refuses it", async () => {
    vi.spyOn(api, "fetch").mockResolvedValue({ user: { id: "u1" }, csrf_token: "t" } as never);
    const post = vi.spyOn(api, "post").mockResolvedValue(result("refused") as never);
    // The test before leaves the connection marked as lost.
    link.reset();
    await ready();
    await until(() =>
      expect(page.box.querySelector('[role="alert"]')?.textContent).toBe("Somebody is gone"),
    );
    expect((await held()).map((game) => game.id)).toEqual(["y9"]);
    expect(await queued((await database())!)).toEqual([]);
    post.mockResolvedValue(result("added") as never);
    await press("Try again");
    await until(async () => expect(await held()).toEqual([]));
  });
});
