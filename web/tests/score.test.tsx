// @vitest-environment jsdom
// The score screen: the pad, the total of a sum, the lead, hidden totals and the timer.
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, ApiError } from "../src/api/client";
import { emptyDraft, newSeat } from "../src/lib/playform";
import { forgetMemory, games, keep } from "../src/play/drafts";
import { Score } from "../src/screens/Score";
import { drawing, typeInto } from "./drawn";
import { records } from "./sample";

vi.mock("../src/session", () => ({ useSession: () => ({ user: { id: "u1" }, users: [] }) }));

let page: ReturnType<typeof drawing>;

beforeEach(async () => {
  vi.useFakeTimers({ now: 1_000_000 });
  page = drawing();
  keep("u1", {
    id: "y9",
    draft: { ...emptyDraft(), game_id: "g1", seats: [newSeat("p1", "One"), newSeat("p2", "Two")] },
    timer: { since: null, sum: 0 },
    hidden: false,
    started_at: 1,
  });
  vi.spyOn(api, "get").mockResolvedValue(records as never);
  await page.draw(createElement(Score, { id: "y9" }));
});

afterEach(() => {
  page.done();
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
  forgetMemory();
});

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
    expect(games("u1")[0]!.draft.seats[0]!.score).toBe("23+4");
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
    expect(games("u1")[0]!.draft.duration).toBe("2");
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
    expect(games("u1")[0]!.draft.duration).toBe("40");
  });

  it("keeps the game when saving fails, and sends no winner nobody chose", async () => {
    const post = vi
      .spyOn(api, "post")
      .mockRejectedValue(new ApiError(0, "offline", "Could not reach it"));
    await press("Finish");
    await press("Save the play");
    expect(page.box.querySelector('[role="alert"]')?.textContent).toBe("Could not reach it");
    expect(games("u1")).toHaveLength(1);
    expect(page.box.textContent).toContain("Try again");
    const body = post.mock.calls[0]![1] as { id: string; players: object[] };
    expect(body.id).toBe("y9");
    expect(body.players[0]).not.toHaveProperty("winner");
    post.mockResolvedValue({} as never);
    await press("Try again");
    expect(games("u1")).toEqual([]);
  });
});
