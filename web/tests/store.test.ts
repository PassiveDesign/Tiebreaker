// Hard problem 9: a download that fails part way never loses what the phone had.
import "fake-indexeddb/auto";

import { beforeEach, describe, expect, it } from "vitest";

import { ApiError } from "../src/api/client";
import type { Change, SyncPage } from "../src/api/types";
import { currentRecords, meta, open, type Db } from "../src/local/db";
import { download, type FetchPage } from "../src/local/feed";

let number = 0;
let db: Db;

beforeEach(async () => {
  db = (await open(`store-${number++}`))!;
});

const change = (seq: number, id: string, data: object | null, type = "game"): Change => ({
  seq,
  type,
  id,
  op: data ? "upsert" : "delete",
  version: seq,
  data: data as Change["data"],
});

const ME = change(1, "me", { id: "me" }, "user");
const named = (seq: number, id: string, name: string) => change(seq, id, { id, name });

/** A server holding a log of changes, answering two at a time. */
function server(log: Change[], feed = "a") {
  const asked: string[] = [];
  const fetchPage: FetchPage = async (since) => {
    asked.push(since);
    const [name, seq] = since === "0" ? [feed, "0"] : since.split(":");
    if (name !== feed) throw new ApiError(410, "resync_required", "Start again");
    const after = log.filter((item) => item.seq > Number(seq));
    const changes = after.slice(0, 2);
    const last = changes.at(-1)?.seq ?? Number(seq);
    return {
      changes,
      next: `${feed}:${last}`,
      has_more: after.length > changes.length,
      remaining: after.length - changes.length,
    } satisfies SyncPage;
  };
  return { asked, fetchPage };
}

const failingAt = (page: number, inner: FetchPage): FetchPage => {
  let calls = 0;
  return (since) => {
    if (++calls === page) return Promise.reject(new ApiError(0, "offline", "Gone"));
    return inner(since);
  };
};

const names = async () =>
  (await currentRecords(db))!
    .filter((record) => record.type === "game" && record.data)
    .map((record) => String(record.data!.name))
    .sort();

const FIRST = [ME, named(2, "a", "A"), named(3, "b", "B")];
// Seven more changes: four pages after what FIRST left.
const MORE = [
  ...FIRST,
  named(4, "c", "C"),
  change(5, "a", null),
  named(6, "d", "D"),
  named(7, "b", "B2"),
  named(8, "e", "E"),
  named(9, "f", "F"),
  named(10, "g", "G"),
];
const ALL = ["B2", "C", "D", "E", "F", "G"];

async function loaded(log: Change[] = FIRST) {
  expect(await download(db, server(log).fetchPage, "me")).toBe(true);
}

describe("the local copy", () => {
  it("keeps the previous copy when a download is cut off", async () => {
    await loaded();
    const full = server(MORE);
    await expect(download(db, failingAt(2, full.fetchPage), "me")).rejects.toThrow("Gone");
    // Every earlier record is there, with the first page applied.
    expect(await names()).toEqual(["B", "C"]);
    const next = server(MORE);
    await download(db, next.fetchPage, "me");
    expect(next.asked[0]).toBe("a:5");
    expect(await names()).toEqual(ALL);
  });

  it("keeps the previous copy when a full download is cut off, empty or malformed", async () => {
    await loaded();
    const before = await currentRecords(db);
    // The server now has another feed, so a full download is needed.
    const fresh = server([ME, named(2, "x", "X"), named(3, "y", "Y")], "b");
    await expect(download(db, failingAt(3, fresh.fetchPage), "me")).rejects.toThrow("Gone");
    expect(await currentRecords(db)).toEqual(before);

    await db.delete("meta", "staging");
    const empty: FetchPage = async (since) => {
      if (since.startsWith("a:")) throw new ApiError(410, "resync_required", "Start again");
      return { changes: [], next: "b:0", has_more: false, remaining: 0 };
    };
    await expect(download(db, empty, "me")).rejects.toThrow("empty");
    expect(await currentRecords(db)).toEqual(before);
    expect(await meta(db, "staging")).toBeUndefined();

    for (const reply of [
      {},
      "<html>",
      { changes: [], next: "a:3", has_more: true },
      { changes: [{ seq: 4 }], next: "a:4", has_more: false },
    ]) {
      await expect(download(db, async () => reply, "me")).rejects.toThrow("not understood");
      expect(await currentRecords(db)).toEqual(before);
    }
  });

  it("swaps only when the new copy is complete", async () => {
    await loaded();
    const next = [ME, named(2, "x", "X"), named(3, "y", "Y"), named(4, "z", "Z")];
    const fresh = server(next, "b");
    let midway: string[] = [];
    const watched: FetchPage = async (since) => {
      if (since === "b:2") midway = await names();
      return fresh.fetchPage(since);
    };
    const progress: [number, number][] = [];
    await download(db, watched, "me", (received, remaining) =>
      progress.push([received, remaining]),
    );
    expect(midway).toEqual(["A", "B"]);
    expect(progress).toEqual([
      [2, 2],
      [4, 0],
    ]);
    expect(await names()).toEqual(["X", "Y", "Z"]);
    expect(await db.count("records")).toBe(4); // the old copy is gone
  });

  it("starts a second time when the new feed changes again, and then gives up", async () => {
    await loaded();
    const gone: FetchPage = async () => {
      throw new ApiError(410, "resync_required", "Start again");
    };
    await expect(download(db, gone, "me")).rejects.toThrow("Start again");
    expect(await names()).toEqual(["A", "B"]);
  });

  it("two tabs cannot move the cursor back", async () => {
    await loaded();
    const log = server(MORE);
    const slow: FetchPage = async (since) => {
      const page = await log.fetchPage(since);
      // Another tab finishes while this reply is on its way.
      await download(db, server(MORE).fetchPage, "me");
      return page;
    };
    expect(await download(db, slow, "me")).toBe(false);
    expect((await meta(db, "current"))!.cursor).toBe("a:10");
    expect(await names()).toEqual(ALL);
  });

  it("keeps an unknown type and unknown fields whole", async () => {
    const odd = { id: "s", shelf_number: 7, nested: { deep: [1, 2] } };
    await loaded([...FIRST, change(4, "s", odd, "sticker"), change(5, "never", null)]);
    const records = (await currentRecords(db))!;
    expect(records.find((record) => record.type === "sticker")!.data).toEqual(odd);
    expect(records.some((record) => record.id === "never")).toBe(false);
  });

  it("a restored record keeps its place", async () => {
    await loaded([...FIRST, change(4, "a", null)]);
    const record = async () => (await currentRecords(db))!.find((item) => item.id === "a")!;
    expect((await record()).data).toBeNull();
    await loaded([...FIRST, change(4, "a", null), named(5, "a", "A again")]);
    expect((await record()).first).toBe(2);
    expect((await record()).data!.name).toBe("A again");
  });
});
