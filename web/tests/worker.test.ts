// The service worker, run with small stand-ins for the browser.
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { describe, expect, it } from "vitest";

const ORIGIN = "https://games.example.test";
const FILES = ["/", "/assets/app.js", "/third-party.txt"];

interface Asked {
  url: string;
  method: string;
  mode: string;
  init?: RequestInit;
}

const address = (key: string | Asked) =>
  new URL(typeof key === "string" ? key : key.url, ORIGIN).href;

function browser(existing: string[] = []) {
  const source = readFileSync(new URL("../worker/sw.js", import.meta.url), "utf8")
    .replace("__VERSION__", "v2")
    .replace("__FILES__;", `${JSON.stringify(FILES)};`);
  const handlers = new Map<string, (event: object) => void>();
  const stored = new Map(existing.map((name) => [name, new Map<string, Response>()]));
  const fetched: string[] = [];
  const asked: Asked[] = [];
  const done: string[] = [];
  let status = 200;
  let type = "text/javascript";
  const failing = new Set<string>();
  const fetch = async (request: Asked) => {
    const { pathname } = new URL(address(request));
    fetched.push(pathname);
    asked.push(request);
    if (failing.has(pathname)) throw new TypeError("offline");
    return new Response("body", { status, headers: { "content-type": type } });
  };
  const caches = {
    keys: async () => [...stored.keys()],
    has: async (name: string) => stored.has(name),
    delete: async (name: string) => stored.delete(name),
    async open(name: string) {
      const held = stored.get(name) ?? new Map<string, Response>();
      stored.set(name, held);
      return {
        match: async (key: string) => held.get(address(key))?.clone(),
        put: async (key: string, response: Response) => void held.set(address(key), response),
        keys: async () => [...held.keys()].map((url) => ({ url })),
        delete: async (request: { url: string }) => held.delete(request.url),
        async addAll(requests: Asked[]) {
          for (const request of requests) held.set(address(request), await fetch(request));
        },
      };
    },
  };
  const page = {
    url: `${ORIGIN}/history`,
    navigate: (url: string) => {
      done.push(`navigate ${url}`);
      return new Promise(() => {}); // never settles: it must not be waited for
    },
  };
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, handler: (event: object) => void) =>
      handlers.set(type, handler),
    skipWaiting: () => done.push("skipWaiting"),
    clients: { claim: async () => done.push("claim"), matchAll: async () => [page] },
    registration: { unregister: async () => done.push("unregister") },
  };
  class Request {
    method = "GET";
    mode = "cors";
    constructor(
      readonly url: string,
      readonly init?: RequestInit,
    ) {}
  }
  runInContext(source, createContext({ self, caches, fetch, Request, URL, Response, Promise }));

  async function run(type: "install" | "activate"): Promise<void> {
    let work: Promise<unknown> = Promise.resolve();
    handlers.get(type)?.({ waitUntil: (promise: Promise<unknown>) => (work = promise) });
    await work;
  }
  /** The worker's reply, or undefined when it leaves the request alone. */
  async function get(url: string, mode = "cors", method = "GET") {
    let reply: Promise<Response> | undefined;
    handlers.get("fetch")?.({
      request: { url: new URL(url, ORIGIN).href, mode, method },
      respondWith: (promise: Promise<Response>) => (reply = promise),
    });
    return reply && (await reply);
  }
  return {
    handlers,
    stored,
    fetched,
    asked,
    done,
    run,
    get,
    answer: (next: number) => (status = next),
    typed: (next: string) => (type = next),
    fail: (path: string) => failing.add(path),
    /** Put a reader file in the cache, as if it had been kept before. */
    keep(...paths: string[]) {
      const held = stored.get("bowershelf-reader") ?? new Map<string, Response>();
      stored.set("bowershelf-reader", held);
      for (const path of paths) held.set(address(path), new Response("kept"));
    },
    kept: () => [...(stored.get("bowershelf-reader")?.keys() ?? [])].map((u) => u.slice(ORIGIN.length)),
  };
}

describe("the service worker", () => {
  it("serves the built app from its cache, and any page address as the app", async () => {
    const app = browser();
    await app.run("install");
    expect(app.fetched).toEqual(FILES);
    expect(app.asked[0]!.init).toEqual({ cache: "reload", headers: { Accept: "text/html" } });
    expect(app.asked[1]!.init).toEqual({ cache: "reload", headers: {} });
    app.fetched.length = 0;
    expect(await app.get("/assets/app.js")).toBeDefined();
    expect(await app.get("/plays/abc?x=1", "navigate")).toBeDefined();
    expect(await app.get("/third-party.txt", "navigate")).toBeDefined();
    expect(app.fetched).toEqual([]);
  });

  it("answers any page address from the cache", async () => {
    const app = browser();
    await app.run("install");
    app.fetched.length = 0;
    expect(await app.get("/history?q=blue", "navigate")).toBeDefined();
    expect(await app.get("/statistics/games/x", "navigate")).toBeDefined();
    expect(app.fetched).toEqual([]);
  });

  it("leaves the API and other sites alone", async () => {
    const app = browser();
    for (const url of ["/api/v1/sync", "/api/health", `https://elsewhere.example.test/x.jpg`]) {
      expect(await app.get(url)).toBeUndefined();
    }
    expect(await app.get("/assets/app.js", "cors", "DELETE")).toBeUndefined();
  });

  it("removes old shells and nothing else", async () => {
    const app = browser(["tiebreaker-shell-v1", "other"]);
    await app.run("install");
    await app.run("activate");
    expect([...app.stored.keys()].sort()).toEqual(["other", "tiebreaker-shell-v2"]);
    expect(app.done).toEqual(["claim"]);
    app.handlers.get("message")!({ data: "update" });
    expect(app.done).toEqual(["claim", "skipWaiting"]);
  });
});
