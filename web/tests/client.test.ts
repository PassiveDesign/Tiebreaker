import { afterEach, describe, expect, it, vi } from "vitest";

import { api, ApiError, errorFrom, messageOf, onSignedOut, onWrite, setCsrf } from "../src/api/client";

afterEach(() => {
  vi.unstubAllGlobals();
  setCsrf("");
  onSignedOut(() => {});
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
