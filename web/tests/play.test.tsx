// @vitest-environment jsdom
// Starting a game: the first answer fills the form, and a sync that arrives later changes nothing.
import "fake-indexeddb/auto";

import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "../src/api/client";
import { closeCopy } from "../src/local/copy";
import { link } from "../src/local/link";
import { Play } from "../src/screens/Play";
import { drawing } from "./drawn";
import { records, reply } from "./sample";

vi.mock("../src/session", () => ({ useSession: () => ({ user: { id: "u1" }, users: [] }) }));

let page: ReturnType<typeof drawing>;
let latest = "y1";

beforeEach(() => {
  page = drawing();
  latest = "y1";
  vi.spyOn(api, "get").mockImplementation(async (path: string) => {
    if (path === "/records") return records as never;
    if (path.startsWith("/history")) return { items: [{ id: latest }] } as never;
    if (path.startsWith("/sheets")) return { sheets: [] } as never;
    return reply as never;
  });
});

afterEach(async () => {
  page.done();
  vi.restoreAllMocks();
  link.reset();
  await closeCopy();
  indexedDB.deleteDatabase("tiebreaker");
});

const buttons = () => [...page.box.querySelectorAll("button")].map((item) => item.textContent);

describe("a new game", () => {
  it("keeps what was picked when a sync arrives", async () => {
    await page.draw(createElement(Play));
    await vi.waitFor(() => expect(buttons()).toContain("Remove Two"));
    const remove = [...page.box.querySelectorAll("button")].find(
      (item) => item.textContent === "Remove Two",
    )!;
    await act(async () => remove.click());

    // Another phone's play has arrived: it is now the latest.
    latest = "y2";
    await act(async () => link.bump());
    await act(async () => new Promise((done) => setTimeout(done, 20)));

    expect(buttons()).toContain("Remove One");
    expect(buttons()).not.toContain("Remove Two");
  });
});
