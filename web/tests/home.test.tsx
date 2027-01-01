// @vitest-environment jsdom
// Home: the figures, and what it says before anything is there.
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, ApiError } from "../src/api/client";
import { dayWords } from "../src/lib/words";
import { syncStatus } from "../src/local/sync";
import { Home, syncWords } from "../src/screens/Home";
import { drawing } from "./drawn";

vi.mock("../src/session", () => ({ useSession: () => ({ user: { id: "u1" }, users: [] }) }));

let page: ReturnType<typeof drawing>;

beforeEach(() => {
  page = drawing();
});

afterEach(() => {
  page.done();
  vi.restoreAllMocks();
});

const figures = () => [...page.box.querySelectorAll("dl dd")].map((value) => value.textContent);

function answers(plays: number, last: string | null) {
  const figures = { plays, games: 6, players: 5, places: 2, last_played_on: last };
  vi.spyOn(api, "get").mockImplementation(async (path) => {
    if (path === "/overview") return { ...figures, version: "0.2.0" } as never;
    if (path === "/backups") return { attention: "failed" } as never;
    if (path === "/records") return { games: [] } as never;
    return { items: [] } as never;
  });
}

describe("home", () => {
  it("says there are no plays yet", async () => {
    answers(0, null);
    await page.draw(createElement(Home));
    expect(page.box.textContent).toContain("No plays yet.");
    expect(figures()).toEqual(["0", "6", "5", "2"]);
    expect(page.box.querySelector('a[href="/import"]')).not.toBeNull();
    expect(page.box.textContent).toContain("The last backup failed");
  });

  it("shows the figures and the last day played", async () => {
    answers(25, "2020-01-20");
    await page.draw(createElement(Home));
    expect(figures()).toEqual(["25", "6", "5", "2"]);
    expect(page.box.textContent).toContain(`Last played on ${dayWords("2020-01-20")}.`);
    expect(page.box.textContent).not.toContain("No plays yet");
  });

  it("offers to try again", async () => {
    vi.spyOn(api, "get").mockRejectedValue(new ApiError(0, "offline", "Could not reach it"));
    await page.draw(createElement(Home));
    expect(page.box.querySelector('[role="alert"]')?.textContent).toBe("Could not reach it");
    expect(page.box.querySelector("button")?.textContent).toBe("Try again");
  });
});

describe("where the phone stands", () => {
  it("is not up to date once the connection is gone", () => {
    const status = { ...syncStatus.get(), upToDate: true };
    expect(syncWords(status, true)).toBe("Up to date");
    expect(syncWords(status, false)).toBe("");
  });
});
