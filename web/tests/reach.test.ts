// When the connection counts as lost, and when it counts as back.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, ApiError } from "../src/api/client";
import { link } from "../src/local/link";
import { ask, lost, steady, cameBack, watch } from "../src/local/reach";

type Server = "ok" | "gone" | "silent" | "hotel";

let clock = Date.parse("2030-01-01T00:00:00Z");
let server: Server = "ok";
let health = 0;
let page = new EventTarget() as EventTarget & { visibilityState: string };
let phone = new EventTarget();
let browser = { onLine: true };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** A request that is never answered, until it is given up. */
const hang = (signal?: AbortSignal | null) =>
  new Promise<Response>((_, reject) => {
    const give = () => reject(new DOMException("Aborted", "AbortError"));
    if (signal?.aborted) give();
    else signal?.addEventListener("abort", give);
  });

function fetching(other: (url: string, init: RequestInit) => Promise<Response>) {
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    if (url !== "/api/health") return other(url, init);
    health += 1;
    if (server === "ok") return Promise.resolve(json({ status: "ok" }));
    if (server === "gone") return Promise.reject(new TypeError("no network"));
    if (server === "hotel") return Promise.resolve(new Response("<html>", { status: 200 }));
    return hang(init.signal);
  });
}

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const state = () => link.get().state;

beforeEach(() => {
  // An hour on, far from any return another test noted.
  clock += 3_600_000;
  vi.useFakeTimers({ now: clock });
  server = "ok";
  health = 0;
  page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  phone = new EventTarget();
  browser = { onLine: true };
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", phone);
  vi.stubGlobal("navigator", browser);
  fetching(async () => json({}));
});

afterEach(async () => {
  await wait(120_000);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  link.reset();
});

/** Watching, with the calls to come back counted. */
function watching() {
  const back = vi.fn();
  return { back, stop: watch({ back }) };
}

describe("asking", () => {
  it("takes only this server's own answer", async () => {
    expect(await ask()).toBe(true);
    for (const other of ["gone", "hotel"] as const) {
      server = other;
      expect(await ask()).toBe(false);
    }
    server = "silent";
    const asked = ask(600);
    await wait(600);
    expect(await asked).toBe(false);
  });

  it("goes offline for a failure only when health does not answer", async () => {
    expect(await lost()).toBe(false);
    expect(state()).toBe("online");
    server = "gone";
    expect(await lost()).toBe(true);
    expect(state()).toBe("offline");
    health = 0;
    expect(await lost()).toBe(true);
    expect(health).toBe(0);
  });
});

describe("the browser's offline event", () => {
  it("is offline within 0.85 s when the server does not answer", async () => {
    const { stop } = watching();
    server = "silent";
    browser.onLine = false;
    phone.dispatchEvent(new Event("offline"));
    await wait(849);
    expect(state()).toBe("online");
    await wait(1);
    expect(state()).toBe("offline");
    stop();
  });

  it("is nothing when the browser is back a moment later", async () => {
    const { stop } = watching();
    server = "gone";
    browser.onLine = false;
    phone.dispatchEvent(new Event("offline"));
    await wait(100);
    browser.onLine = true;
    await wait(1000);
    expect([state(), health]).toEqual(["online", 0]);
    stop();
  });

  it("is nothing when the server still answers", async () => {
    const { stop } = watching();
    browser.onLine = false;
    phone.dispatchEvent(new Event("offline"));
    await wait(1000);
    expect(state()).toBe("online");
    stop();
  });
});

describe("an open request", () => {
  const failure = (run: Promise<unknown>) =>
    run.then(
      () => null,
      (error: unknown) => error as ApiError,
    );

  it("fails as offline when nothing answers", async () => {
    server = "gone";
    fetching(async () => {
      throw new TypeError("no network");
    });
    expect((await failure(api.fetch("/session")))?.code).toBe("offline");
    expect(state()).toBe("offline");
  });

  it("fails alone when the server answers its health", async () => {
    fetching(async () => {
      throw new TypeError("reset");
    });
    const error = await failure(api.fetch("/session"));
    expect([error?.status, error?.code, state()]).toEqual([0, "no_answer", "online"]);
  });

  it("is ended within 11 s when the server stops answering", async () => {
    server = "silent";
    fetching((_, init) => hang(init.signal));
    const done = failure(api.post("/plays", {}, { wait: 60_000 }));
    await wait(10_999);
    expect(state()).toBe("online");
    await wait(1);
    expect((await done)?.code).toBe("offline");
    expect(state()).toBe("offline");
  });

  it("is ended when something else found the server gone", async () => {
    server = "gone";
    fetching((_, init) => hang(init.signal));
    const done = failure(api.post("/plays", {}));
    link.set("offline");
    await wait(3000);
    expect((await done)?.code).toBe("offline");
  });

  it("is left alone for a minute while the server answers", async () => {
    let answer = (_: Response) => {};
    fetching(() => new Promise((resolve) => (answer = resolve)));
    const done = api.post("/games", {});
    await wait(60_000);
    expect(state()).toBe("online");
    answer(json({ found: 1 }));
    expect(await done).toEqual({ found: 1 });
  });

  it("asks nothing when the caller gives it up, or the server says it is busy", async () => {
    server = "gone";
    fetching((_, init) => hang(init.signal));
    const abort = new AbortController();
    const done = failure(api.fetch("/history", { signal: abort.signal }));
    abort.abort();
    expect((await done)?.name).toBe("AbortError");
    const busy = { detail: { code: "too_busy", message: "Busy" } };
    fetching(async () => json(busy, 503));
    expect((await failure(api.post("/games", {})))?.code).toBe("too_busy");
    expect([state(), health]).toEqual(["online", 0]);
  });
});

describe("coming back", () => {
  it("asks after 3, 5, 10 and then every 15 s", async () => {
    const { back, stop } = watching();
    server = "gone";
    link.set("offline");
    const at: number[] = [];
    const began = Date.now();
    let seen = 0;
    for (let second = 0; second < 60; second++) {
      await wait(1000);
      if (health > seen) at.push((Date.now() - began) / 1000);
      seen = health;
    }
    expect(at).toEqual([3, 8, 18, 33, 48]);
    expect(back).not.toHaveBeenCalled();
    server = "ok";
    await wait(15_000);
    expect(back).toHaveBeenCalled();
    stop();
  });

  it("needs two answers soon after the last return", async () => {
    cameBack();
    health = 0;
    const soon = steady();
    await wait(2999);
    expect(health).toBe(1);
    await wait(1);
    expect([await soon, health]).toEqual([true, 2]);
    await wait(60_000);
    health = 0;
    expect([await steady(), health]).toEqual([true, 1]);
  });

  it("is noticed from the online event and from the page being looked at", async () => {
    const { back, stop } = watching();
    link.set("offline");
    phone.dispatchEvent(new Event("online"));
    await wait(0);
    expect(back).toHaveBeenCalledTimes(1);
    page.visibilityState = "hidden";
    page.dispatchEvent(new Event("visibilitychange"));
    await wait(20_000);
    expect(back).toHaveBeenCalledTimes(1);
    page.visibilityState = "visible";
    link.set("online");
    page.dispatchEvent(new Event("visibilitychange"));
    expect(back).toHaveBeenCalledTimes(2);
    stop();
  });

  it("does not flicker on a weak connection", async () => {
    // As the app does: back means a sync, which says online when the server answers.
    const stop = watch({
      back: () => {
        if (server !== "ok") return;
        if (state() === "offline") cameBack();
        link.set("online");
      },
    });
    // It starts away, on the edge of reach.
    link.set("offline");
    let was = state();
    const changes: number[] = [];
    const unsubscribe = link.subscribe(() => {
      if (state() !== was) changes.push(Date.now());
      was = state();
    });
    // 20 rounds of 2 s down and 1 s up.
    for (let round = 0; round < 20; round++) {
      server = "gone";
      void lost();
      await wait(2000);
      server = "ok";
      phone.dispatchEvent(new Event("online"));
      await wait(1000);
    }
    expect(changes.length).toBeGreaterThan(0);
    for (const from of changes) {
      expect(changes.filter((at) => at >= from && at < from + 60_000).length).toBeLessThanOrEqual(2);
    }
    unsubscribe();
    stop();
  });
});
