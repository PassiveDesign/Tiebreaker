import "fake-indexeddb/auto";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  api,
  ApiError,
  errorFrom,
  messageOf,
  onSignedOut,
  onWrite,
  setCsrf,
  setLocal,
} from "../src/api/client";
import { closeCopy, database, local, saveAccount } from "../src/local/copy";
import { setMeta } from "../src/local/db";
import { link } from "../src/local/link";

afterEach(() => {
  vi.unstubAllGlobals();
  setCsrf("");
  onSignedOut(() => {});
  link.reset();
});

function reply(status: number, body?: unknown, headers: Record<string, string> = {}) {
  const calls: [string, RequestInit][] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push([url, init]);
    const text = body === undefined ? null : typeof body === "string" ? body : JSON.stringify(body);
    return new Response(text, { status, headers });
  });
  return calls;
}

async function failure(run: Promise<unknown>): Promise<ApiError> {
  try {
    await run;
  } catch (error) {
    return error as ApiError;
  }
  throw new Error("it did not fail");
}

describe("client", () => {
  it("sends the CSRF header with anything that changes data", async () => {
    const calls = reply(200, {});
    await api.get("/overview");
    await api.post("/session", { username: "a" });
    setCsrf("abc");
    await api.post("/users", {});
    const header = (index: number) =>
      (calls[index]![1].headers as Record<string, string>)["X-Tiebreaker-CSRF"];
    expect([header(0), header(1), header(2)]).toEqual([undefined, "1", "abc"]);
    expect(calls[2]![0]).toBe("/api/v1/users");
    expect(calls[1]![1].body).toBe('{"username":"a"}');
  });

  it("reads this server's errors and the framework's", () => {
    const own = errorFrom(409, { detail: { code: "username_taken", message: "Taken" } }, null);
    expect([own.code, own.message]).toEqual(["username_taken", "Taken"]);
    const listed = errorFrom(422, { detail: [{ loc: ["body", "password"], msg: "Bad" }] }, null);
    expect(listed.errors).toEqual([{ field: "password", message: "Bad" }]);
    expect(errorFrom(413, undefined, null).code).toBe("too_large");
    expect(errorFrom(500, "<html>", null).code).toBe("server_error");
  });

  it("says how long to wait after too many attempts", () => {
    expect(errorFrom(429, undefined, "121").message).toContain("3 minutes");
    expect(errorFrom(429, undefined, "5").message).toContain("a minute");
  });

  it("copes with no network and with a page that is not ours", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("no network");
    });
    expect((await failure(api.get("/overview"))).code).toBe("offline");
    reply(200, "<html>");
    expect((await failure(api.get("/overview"))).code).toBe("offline");
  });

  it("says when the session has ended, and takes an empty reply", async () => {
    const seen = vi.fn();
    onSignedOut(seen);
    reply(204);
    expect(await api.remove("/session")).toBeUndefined();
    reply(401, { detail: { code: "not_signed_in", message: "Sign in first" } });
    await failure(api.get("/overview"));
    expect(seen).toHaveBeenCalledOnce();
    expect(messageOf(new Error("x"))).toBe("Something went wrong. Try again.");
  });
});


describe("what else a refusal says", () => {
  it("is kept, and writes are told of", async () => {
    const detail = { code: "stale_version", message: "Changed", conflicts: [{ field: "x" }] };
    expect(errorFrom(409, { detail }, null).extra).toEqual({ conflicts: [{ field: "x" }] });
    const told = vi.fn();
    onWrite(told);
    reply(200, {});
    await api.get("/overview");
    expect(told).not.toHaveBeenCalled();
    await api.put("/plays/1", {});
    await api.patch("/games/1", {});
    expect(told).toHaveBeenCalledTimes(2);
  });
});

describe("reading with a copy on the phone", () => {
  afterEach(async () => {
    setLocal(null);
    await closeCopy();
    indexedDB.deleteDatabase("tiebreaker");
    link.reset();
  });

  const me = { id: "u1", username: "first", display_name: "First", is_admin: true, version: 1 };
  const place = { id: "c", version: 1, name: "From the copy" };

  /** A copy with one place, and what waits to upload. */
  async function phone(...queue: [string, "waiting" | "sent" | "refused", string?][]) {
    const db = (await database())!;
    const at = "2026-01-01T00:00:00Z";
    await setMeta(db, "current", { generation: 1, cursor: "a:1", synced_at: at });
    await saveAccount({ user: me, users: [me], version: "0.3.0" });
    await db.put("records", {
      generation: 1,
      type: "place",
      id: "c",
      first: 1,
      version: 1,
      data: place,
    });
    for (const [id, state, user] of queue) {
      await db.add("queue", {
        id,
        type: "place",
        data: { name: "Waiting place" },
        user_id: user ?? me.id,
        label: id,
        queued_at: at,
        state,
        problem: null,
      });
    }
    setLocal(local);
  }

  const server = () => reply(200, { from: "server" });
  const names = async () =>
    (await api.get<{ places: { name: string }[] }>("/records")).places?.map((item) => item.name);
  const fromServer = async (path: string) =>
    expect(await api.get(path), path).toEqual({ from: "server" });

  it("asks the server first, but not for what a waiting entry changes", async () => {
    await phone(["w", "waiting"]);
    server();
    expect(await names()).toEqual(["From the copy", "Waiting place"]);
    expect(await api.get("/history?limit=5")).toEqual({ items: [], total: 0 });
    await fromServer("/bin");
    await fromServer("/backups");
    await fromServer("/games/x/join?into=y");
    await fromServer("/plays/uploaded");
    await fromServer("/sheets?game_id=uploaded");
    // The copy knows no such person: the server is asked.
    await fromServer("/statistics/people/nobody");
  });

  it("asks the server when nothing of this person waits", async () => {
    await phone(["a", "sent"], ["b", "refused"], ["c", "waiting", "somebody else"]);
    server();
    await fromServer("/history");
    await fromServer("/records");
  });

  it("answers from the copy without the server, and says what needs it", async () => {
    await phone();
    link.set("offline");
    expect(await names()).toEqual(["From the copy"]);
    await expect(api.get("/bin")).rejects.toThrow("Needs a connection");
  });

  it("says when there is no copy", async () => {
    setLocal(local);
    link.set("offline");
    await expect(api.get("/history")).rejects.toThrow("no copy yet");
  });
});
