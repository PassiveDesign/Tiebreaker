// @vitest-environment jsdom
// What waits to upload: each entry, and what can be done with a refused one.
import "fake-indexeddb/auto";

import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { closeCopy, database } from "../src/local/copy";
import type { Queued } from "../src/local/db";
import { queued } from "../src/local/queue";
import { Waiting } from "../src/screens/Waiting";
import { drawing } from "./drawn";

vi.mock("../src/session", () => {
  const users = [
    { id: "u1", display_name: "One" },
    { id: "u2", display_name: "Two" },
  ];
  return { useSession: () => ({ user: users[0], users, version: "0.3.0" }) };
});

let page: ReturnType<typeof drawing>;

const entry = (id: string, more: Partial<Queued>): Queued => ({
  id,
  type: "play",
  data: {},
  user_id: "u1",
  label: `Entry ${id}`,
  queued_at: "2026-01-01T00:00:00Z",
  state: "waiting",
  problem: null,
  ...more,
});

beforeEach(async () => {
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  page = drawing();
  const db = (await database())!;
  const problem = { code: "unknown_id", message: "Somebody is gone", errors: [] };
  await db.add("queue", entry("a", { state: "refused", problem, game: { id: "a" } }));
  await db.add("queue", entry("b", { user_id: "u2" }));
});

afterEach(async () => {
  page.done();
  await closeCopy();
  indexedDB.deleteDatabase("tiebreaker");
});

const button = (words: string) =>
  [...document.querySelectorAll("button")].find((found) => found.textContent === words)!;
const press = async (words: string) => act(async () => button(words).click());

describe("waiting to upload", () => {
  it("shows whose each is and why one was refused", async () => {
    await page.draw(createElement(Waiting));
    await vi.waitFor(() => expect(page.box.textContent).toContain("Entry a"));
    expect(page.box.textContent).toContain("Play · One · not accepted");
    expect(page.box.textContent).toContain("Somebody is gone");
    expect(page.box.textContent).toContain("Waits for Two to sign in here");
  });

  it("discards only after asking", async () => {
    await page.draw(createElement(Waiting));
    await vi.waitFor(() => expect(button("Discard")).toBeDefined());
    await press("Discard");
    expect(await queued((await database())!)).toHaveLength(2);
    const dialog = document.querySelector("dialog")!;
    const sure = [...dialog.querySelectorAll("button")].find((b) => b.textContent === "Discard")!;
    await act(async () => sure.click());
    await vi.waitFor(async () => expect(await queued((await database())!)).toHaveLength(1));
  });

  it("opens a refused play again", async () => {
    await page.draw(createElement(Waiting));
    await vi.waitFor(() => expect(button("Open again")).toBeDefined());
    await press("Open again");
    await vi.waitFor(() => expect(window.location.pathname + window.location.search).toBe("/past?game=a"));
    const db = (await database())!;
    expect((await db.getAll("games")).map((game) => game.id)).toEqual(["a"]);
  });
});
