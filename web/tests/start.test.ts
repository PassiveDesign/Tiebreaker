// Opening the app with and without the server: a phone with a copy opens on it, also when its
// session has ended.
import "fake-indexeddb/auto";

import { afterEach, describe, expect, it, vi } from "vitest";

import { closeCopy, saveAccount, database } from "../src/local/copy";
import { setMeta } from "../src/local/db";
import { link } from "../src/local/link";
import { start } from "../src/session";

const user = { id: "u1", username: "first", display_name: "First", is_admin: true, version: 1 };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const ended = { detail: { code: "not_signed_in", message: "Sign in first" } };

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await closeCopy();
  indexedDB.deleteDatabase("tiebreaker");
  link.reset();
});

async function copied(): Promise<void> {
  const db = (await database())!;
  await setMeta(db, "current", { generation: 1, cursor: "a:1", synced_at: "2026-01-01T00:00:00Z" });
  await saveAccount({ user, users: [user], version: "0.3.0" });
}

describe("starting", () => {
  it("opens on the copy when the session has ended", async () => {
    await copied();
    vi.stubGlobal("fetch", async () => json(ended, 401));
    expect(await start()).toEqual({
      at: "signed-in",
      user,
      users: [user],
      version: "0.3.0",
    });
    expect(link.get().state).toBe("expired");
  });

  it("opens on the copy within 2.5 s when nothing answers", async () => {
    await copied();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let asked = false;
    vi.stubGlobal(
      "fetch",
      (_: string, init?: RequestInit) =>
        new Promise<Response>((_, reject) => {
          asked = true;
          init?.signal?.addEventListener("abort", () => reject(new DOMException("x", "AbortError")));
        }),
    );
    let found: unknown;
    const opened = start().then((state) => (found = state));
    await vi.waitFor(() => expect(asked).toBe(true));
    await vi.advanceTimersByTimeAsync(2499);
    expect(found).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    await opened;
    expect(found).toMatchObject({ at: "signed-in", user });
    expect(link.get().state).toBe("offline");
  });

  it("asks who is there when there is no copy and no session", async () => {
    vi.stubGlobal("fetch", async (url: string) =>
      url === "/api/v1/setup" ? json({ needed: false }) : json(ended, 401),
    );
    expect(await start()).toEqual({ at: "signed-out" });
  });

  it("says so when there is no copy and no answer", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("no network");
    });
    await expect(start()).rejects.toThrow("Could not reach Tiebreaker");
  });
});
