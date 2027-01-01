// One sync: upload, then say the server is in reach, then download, then forget (hard
// problem 7).
import "fake-indexeddb/auto";

import { afterEach, describe, expect, it, vi } from "vitest";

import { save, saveRecord } from "../src/local/add";
import { closeCopy, database, holding } from "../src/local/copy";
import { link } from "../src/local/link";
import { enqueue, queued } from "../src/local/queue";
import { run, syncStatus } from "../src/local/sync";

const user = { id: "u1", username: "first", display_name: "First", is_admin: true, version: 1 };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const mine = { seq: 1, type: "user", id: user.id, op: "upsert", version: 1, data: user };
const page = (next: string) => json({ changes: [mine], next, has_more: false, remaining: 0 });

afterEach(async () => {
  vi.unstubAllGlobals();
  await closeCopy();
  indexedDB.deleteDatabase("tiebreaker");
  link.reset();
  syncStatus.reset();
});

const entry = (id: string) => ({
  id,
  type: "place" as const,
  data: {},
  user_id: user.id,
  label: id,
});

const add = async (id: string) => enqueue((await database())!, entry(id));

const states = async () =>
  (await queued((await database())!)).map((item) => `${item.id}:${item.state}`);

interface Sent {
  sent_at: string;
  entries: { id: string }[];
}

/** A server that records what it is asked, and in which state the app was then. */
function server(options: { refuse?: boolean; during?: () => Promise<void> } = {}) {
  const asked: string[] = [];
  const bodies: Sent[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const path = url.replace("/api/v1", "").split("?")[0]!;
    asked.push(`${path} ${link.get().state}`);
    if (path === "/api/health") return json({ status: "ok", version: "9" });
    if (path === "/session") return json({ user, csrf_token: "c" });
    if (path === "/users") return json([user]);
    if (path === "/sync/additions") {
      if (options.refuse) {
        return json({ detail: { code: "not_signed_in", message: "Sign in first" } }, 401);
      }
      const body = JSON.parse(String(init!.body)) as Sent;
      bodies.push(body);
      await options.during?.();
      return json({ results: body.entries.map(({ id }) => ({ id, status: "added" })) });
    }
    // Confirmed entries are still queued while the download runs.
    asked.push((await states()).join(","));
    return page("a:1");
  });
  return { asked, bodies };
}

describe("sync", () => {
  it("uploads, goes online, downloads and only then forgets", async () => {
    link.set("offline");
    await add("a");
    const { asked, bodies } = server();
    await run();
    expect(asked).toEqual([
      "/api/health offline",
      "/session offline",
      "/sync/additions offline",
      "/sync online",
      "a:sent",
      "/users online",
      "/api/health online",
    ]);
    expect(Date.parse(bodies[0]!.sent_at)).toBeGreaterThan(0);
    expect(await states()).toEqual([]);
    expect(syncStatus.get()).toMatchObject({ upToDate: true, waiting: 0, error: "" });
    expect(holding()).toBe(true);
  });

  it("keeps the queue when the session ends half way", async () => {
    server();
    await run(); // a copy is held from here
    await add("a");
    const { asked } = server({ refuse: true });
    await run();
    expect(asked.some((line) => line.startsWith("/sync "))).toBe(false);
    expect(await states()).toEqual(["a:waiting"]);
    expect(link.get().state).toBe("expired");
    expect(syncStatus.get().upToDate).toBe(false);
  });

  it("runs once more for a write during a run", async () => {
    await add("a");
    let second: Promise<void> | undefined;
    const { asked } = server({
      during: async () => {
        if (second) return;
        await add("b");
        second = run();
      },
    });
    await run();
    await second;
    expect(asked.filter((line) => line.startsWith("/sync/additions"))).toHaveLength(2);
    expect(await states()).toEqual([]);
  });

  it("reaches a restored server exactly once", async () => {
    server();
    await run(); // a copy is held from here
    await add("a");
    // The server has it, and then is put back to before: its cursor is refused once.
    const held = new Set<string>();
    let restored = false;
    const posted: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const path = url.replace("/api/v1", "").split("?")[0]!;
      if (path === "/api/health") return json({ status: "ok", version: "9" });
      if (path === "/session") return json({ user, csrf_token: "c" });
      if (path === "/users") return json([user]);
      if (path === "/sync/additions") {
        const { entries } = JSON.parse(String(init!.body)) as Sent;
        const results = entries.map(({ id }) => {
          const status = held.has(id) ? "already" : "added";
          held.add(id);
          posted.push(`${id} ${status}`);
          return { id, status };
        });
        return json({ results });
      }
      if (!restored) {
        restored = true;
        held.clear(); // the backup was from before the addition
        return json({ detail: { code: "resync_required", message: "Start again" } }, 410);
      }
      return page("b:1");
    });
    await run();
    expect(posted).toEqual(["a added", "a added"]);
    expect([...held]).toEqual(["a"]);
    expect(await states()).toEqual([]);
  });
});

describe("saving", () => {
  it("says added when the server has it, and waiting when it is out of reach", async () => {
    server();
    expect(await save(entry("a"))).toBe("added");
    await run();
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("no network");
    });
    expect(await save(entry("b"))).toBe("waiting");
    expect(link.get().state).toBe("offline");
    expect(await states()).toEqual(["b:waiting"]);
  });

  it("says why when the server refuses, and keeps the entry", async () => {
    vi.stubGlobal("fetch", async (url: string) => {
      if (url === "/api/v1/session") return json({ user, csrf_token: "c" });
      const result = { id: "a", status: "refused", code: "unknown_id", message: "Gone" };
      return json({ results: [{ ...result, errors: [] }] });
    });
    await expect(save(entry("a"))).rejects.toThrow("Gone");
    expect(await states()).toEqual(["a:refused"]);
  });

  it("does not wait for the server for a new record when there is a copy", async () => {
    server();
    await run();
    vi.stubGlobal("fetch", () => new Promise<Response>(() => {}));
    expect(await saveRecord(entry("a"))).toBe("waiting");
    expect(await states()).toEqual(["a:waiting"]);
  });
});
