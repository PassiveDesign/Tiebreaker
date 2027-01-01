// Offline statistics, history and plays equal the server's (acceptance 2): the feed of an
// invented household goes through the real download, and every recorded reply must come back.
import "fake-indexeddb/auto";

import { beforeAll, describe, expect, it } from "vitest";

import type { Change, SyncPage } from "../src/api/types";
import { answer } from "../src/local/answers";
import { currentRecords, open, type Account } from "../src/local/db";
import { download } from "../src/local/feed";
import { snapshot, type Snapshot } from "../src/local/snapshot";
import file from "./cases/replica.json";

const changes = file.changes as unknown as Change[];
const PAGE = 7;

/** Equal, but for the last digits of an average or a rate. */
function close(found: unknown, expected: unknown, at: string): void {
  if (typeof expected === "number" && typeof found === "number") {
    expect(Math.abs(found - expected), at).toBeLessThan(1e-9);
  } else if (Array.isArray(expected)) {
    expect(Array.isArray(found) && found.length, `${at}.length`).toBe(expected.length);
    expected.forEach((item, index) => close((found as unknown[])[index], item, `${at}[${index}]`));
  } else if (typeof expected === "object" && expected !== null) {
    const keys = (value: object) => Object.keys(value).sort();
    expect(keys(found as object), at).toEqual(keys(expected));
    for (const [key, value] of Object.entries(expected)) {
      close((found as Record<string, unknown>)[key], value, `${at}.${key}`);
    }
  } else {
    expect(found, at).toBe(expected);
  }
}

describe("the copy of an invented household", () => {
  let copy: Snapshot;
  let account: Account;

  beforeAll(async () => {
    const db = (await open("replica"))!;
    const fetchPage = async (since: string): Promise<SyncPage> => {
      const after = Number(since.split(":")[1] ?? 0);
      const rest = changes.filter((change) => change.seq > after);
      const page = rest.slice(0, PAGE);
      return {
        changes: page,
        next: `feed:${page.at(-1)?.seq ?? after}`,
        has_more: rest.length > page.length,
        remaining: rest.length - page.length,
      };
    };
    expect(await download(db, fetchPage, file.people[0]!)).toBe(true);
    copy = snapshot((await currentRecords(db))!, []);
    const user = copy.users.find((found) => found.id === file.people[0])!;
    account = { user, users: copy.users, version: file.version };
  });

  it("answers every path as the server did", () => {
    expect(file.replies.length).toBeGreaterThan(200);
    for (const { path, reply } of file.replies) {
      close(answer(path, copy, account), reply, path);
    }
  });
});
