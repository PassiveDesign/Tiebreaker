// Hard problem 4: what is added on the phone survives closing, and is never lost or doubled.
import "fake-indexeddb/auto";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "../src/api/client";
import type { Addition, AdditionResult } from "../src/api/types";
import { open, type Db } from "../src/local/db";
import {
  discard,
  enqueue,
  forgetSent,
  MAX_ENTRIES,
  needs,
  queued,
  reopen,
  resend,
  retry,
  send,
  type Post,
} from "../src/local/queue";

let number = 0;
let name = "";
let db: Db;

beforeEach(async () => {
  name = `queue-${number++}`;
  db = (await open(name))!;
});

const add = (id: string, fields: Record<string, unknown> = {}, type = "game", user = "me") =>
  enqueue(db, {
    id,
    type: type as Addition["type"],
    data: fields,
    user_id: user,
    label: id,
  });

const states = async () => (await queued(db)).map((entry) => `${entry.id}:${entry.state}`);

const result = (id: string, status: AdditionResult["status"]): AdditionResult => ({
  id,
  status,
  code: status === "refused" ? "bad_name" : null,
  message: status === "refused" ? "Wrong digit" : null,
  errors: [],
  possible_duplicates: [],
});

/** A server answering by ID; "added" unless told otherwise. */
function server(answers: Record<string, AdditionResult["status"]> = {}) {
  const requests: string[][] = [];
  const post: Post = async (entries) => {
    requests.push(entries.map((entry) => entry.id));
    return { results: entries.map((e) => result(e.id, answers[e.id] ?? "added")) };
  };
  return { requests, post };
}

const failing =
  (error: ApiError): Post =>
  () =>
    Promise.reject(error);

describe("the queue", () => {
  it("survives closing", async () => {
    await add("a");
    await add("b");
    await add("a", { name: "corrected" });
    db.close();
    db = (await open(name))!;
    const kept = await queued(db);
    expect(kept.map((entry) => entry.id)).toEqual(["a", "b"]);
    expect(kept[0]!.data).toEqual({ name: "corrected" });
    expect(kept[0]!.queued_at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  });

  it("keeps an entry until the server confirms it", async () => {
    await add("a");
    await add("b");
    for (const error of [
      new ApiError(0, "offline", "No answer"),
      new ApiError(500, "server_error", "Broken"),
      new ApiError(409, "wrong_person", "No"),
    ]) {
      await expect(send(db, "me", failing(error))).rejects.toBe(error);
      expect(await states()).toEqual(["a:waiting", "b:waiting"]);
    }
    await send(db, "me", server({ a: "failed" }).post);
    expect(await states()).toEqual(["a:waiting", "b:sent"]);
    // Sent entries stay until a later download has finished.
    await forgetSent(db, ["a", "b"]);
    expect(await states()).toEqual(["a:waiting"]);
  });

  it("sends the same ids after a lost reply", async () => {
    await add("a");
    await add("b", { game_id: "a" }, "play");
    const first = server();
    const lost: Post = async (entries) => {
      await first.post(entries);
      throw new ApiError(0, "offline", "The reply was lost");
    };
    await expect(send(db, "me", lost)).rejects.toThrow("lost");
    const again = server({ a: "already", b: "already" });
    await send(db, "me", again.post);
    expect(again.requests).toEqual(first.requests);
    expect(await states()).toEqual(["a:sent", "b:sent"]);
  });

  it("keeps refused entries and other people's", async () => {
    await add("a");
    await add("theirs", {}, "game", "second");
    const answers = server({ a: "refused" });
    await send(db, "me", answers.post);
    await send(db, "me", answers.post);
    expect(answers.requests).toEqual([["a"]]);
    expect(await states()).toEqual(["a:refused", "theirs:waiting"]);
    expect((await queued(db))[0]!.problem).toEqual({
      code: "bad_name",
      message: "Wrong digit",
      errors: [],
    });
    await retry(db, "a");
    expect(await states()).toEqual(["a:waiting", "theirs:waiting"]);
    await discard(db, "a");
    expect(await states()).toEqual(["theirs:waiting"]);
  });

  it("a play waits for its guest", async () => {
    await add("t", {}, "player");
    for (let index = 0; index < MAX_ENTRIES; index++) await add(`filler-${index}`, {}, "place");
    await add("c", { game_id: "g", players: [{ player_id: "t" }] }, "play");
    const failed = server({ t: "failed" });
    await send(db, "me", failed.post);
    // The play falls in the second request, and is left out of it.
    expect(failed.requests.flat()).not.toContain("c");
    expect((await queued(db)).at(-1)!.state).toBe("waiting");

    // In one request with its guest, the server says the play has to wait.
    const refused = server({ t: "refused", c: "failed" });
    await send(db, "me", refused.post);
    expect(refused.requests).toEqual([["t", "c"]]);
    expect((await queued(db)).at(-1)!.state).toBe("waiting");
    // With the guest refused, the play is not even asked about.
    const quiet = server();
    await send(db, "me", quiet.post);
    expect(quiet.requests).toEqual([]);

    await retry(db, "t");
    const answers = server();
    await send(db, "me", answers.post);
    expect(answers.requests).toEqual([["t", "c"]]);
    expect((await queued(db)).at(-1)!.state).toBe("sent");
  });

  it("sends a guest before the play, whatever was queued first", async () => {
    await add("p", { game_id: "g", players: [{ player_id: "t" }] }, "play");
    await add("t", {}, "player");
    const answers = server();
    await send(db, "me", answers.post);
    expect(answers.requests).toEqual([["t", "p"]]);
    expect(needs({ type: "play", data: { game_id: "g", expansions: ["x"] } })).toEqual(["g", "x"]);
  });

  it("splits a long queue by number and by size", async () => {
    for (let index = 0; index < MAX_ENTRIES + 1; index++) await add(`n${index}`);
    await add("big", { notes: "x".repeat(400_000) });
    await add("bigger", { notes: "x".repeat(400_000) });
    const answers = server();
    await send(db, "me", answers.post);
    expect(answers.requests.map((request) => request.length)).toEqual([MAX_ENTRIES, 2, 1]);
  });

  it("finds the one entry that spoils a request", async () => {
    await add("a");
    await add("poison");
    await add("b");
    const answers = server();
    const post: Post = (entries) =>
      entries.some((entry) => entry.id === "poison")
        ? Promise.reject(new ApiError(422, "invalid", "Some of that is not valid"))
        : answers.post(entries);
    await send(db, "me", post);
    expect(await states()).toEqual(["a:sent", "poison:refused", "b:sent"]);
  });

  it("queues no lone surrogate", async () => {
    await add("a", { name: "ok \ud83d\ude00 bad \ud800", list: ["\udc00"] });
    const [entry] = await queued(db);
    expect(entry!.data).toEqual({ name: "ok \ud83d\ude00 bad \ufffd", list: ["\ufffd"] });
  });

  it("keeps everything when the whole request is not found", async () => {
    await add("a");
    await expect(send(db, "me", failing(new ApiError(404, "not_found", "No")))).rejects.toThrow();
    expect(await states()).toEqual(["a:waiting"]);
  });
});

describe("after being told to start again", () => {
  it("sends once more what was sent, and leaves the rest alone", async () => {
    await add("a");
    await add("b");
    await send(db, "me", server({ b: "refused" }).post);
    expect(await resend(db)).toBe(true);
    expect(await states()).toEqual(["a:waiting", "b:refused"]);
    const again = server({ a: "already" });
    await send(db, "me", again.post);
    expect(again.requests).toEqual([["a"]]);
    expect(await resend(db)).toBe(true);
    await discard(db, "a");
    expect(await resend(db)).toBe(false);
  });
});

const game = { id: "p", made_by: "the scoring screen" };

const games = async () => (await db.getAll("games")).map((kept) => kept.id);

const save = (dropGame?: string) =>
  enqueue(
    db,
    { id: "p", type: "play", data: {}, user_id: "me", label: "A play", game },
    dropGame,
  );

describe("a game becoming a play", () => {
  beforeEach(async () => {
    await db.put("games", { id: "p", user_id: "me", saved_at: 1, data: game });
  });

  it("is never in neither place", async () => {
    // The write fails before it is committed: the game is still in progress.
    const broken = vi.spyOn(IDBObjectStore.prototype, "delete").mockImplementationOnce(() => {
      throw new DOMException("The disk is full", "QuotaExceededError");
    });
    await expect(save("p")).rejects.toThrow("full");
    broken.mockRestore();
    await new Promise((done) => setTimeout(done));
    expect([await games(), await states()]).toEqual([["p"], []]);
    // And after it, the entry is there and the game is not.
    await save("p");
    db.close();
    db = (await open(name))!;
    expect([await games(), await states()]).toEqual([[], ["p:waiting"]]);
  });

  it("is opened again when the server refused it", async () => {
    await save("p");
    expect(await reopen(db, "p")).toBe(false);
    await send(db, "me", server({ p: "refused" }).post);
    expect(await reopen(db, "p")).toBe(true);
    expect([await games(), await states()]).toEqual([["p"], []]);
    expect((await db.get("games", "p"))!.data).toEqual(game);
  });
});
