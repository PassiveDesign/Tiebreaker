import { afterEach, describe, expect, it, vi } from "vitest";

import { api } from "../src/api/client";
import { PAGE_SIZE, Pages, pagesFor, type PageReply } from "../src/lib/pages";

afterEach(() => vi.unstubAllGlobals());

const TOTAL = 5000;
const rows = (offset: number) =>
  Array.from({ length: Math.min(PAGE_SIZE, TOTAL - offset) }, (_, index) => offset + index);

/** A server that answers only when told to. */
function server() {
  const asked: { offset: number; signal: AbortSignal; answer: () => Promise<void> }[] = [];
  const fetch = (offset: number, _: number, signal: AbortSignal) =>
    new Promise<PageReply<number>>((resolve) => {
      asked.push({
        offset,
        signal,
        answer: async () => {
          resolve({ items: rows(offset), total: TOTAL });
          await Promise.resolve();
        },
      });
    });
  const answerAll = async () => {
    for (let index = 0; index < asked.length; index++) await asked[index]!.answer();
  };
  return { asked, fetch, answerAll };
}

describe("pages", () => {
  it("asks only for what is in view, even after a jump to the end", async () => {
    const { asked, fetch, answerAll } = server();
    const pages = new Pages(fetch);
    pages.want(0, 0);
    await answerAll();
    pages.want(4975, 4999);
    await answerAll();
    expect(asked.map((request) => request.offset)).toEqual([0, 4900]);
    expect(pages.total).toBe(TOTAL);
    expect(pages.get(4999)).toBe(4999);
    expect(pages.get(2000)).toBeUndefined();
  });

  it("runs two requests at once and cancels those no longer in view", async () => {
    const { asked, fetch } = server();
    const pages = new Pages(fetch);
    pages.want(0, 399);
    expect(asked.map((request) => request.offset)).toEqual([0, 100]);
    pages.want(1000, 1010);
    expect(asked.slice(0, 2).every((request) => request.signal.aborted)).toBe(true);
    expect(asked.map((request) => request.offset)).toEqual([0, 100, 1000]);
    // The late replies change nothing.
    await asked[0]!.answer();
    expect([pages.total, pages.get(0)]).toEqual([null, undefined]);
    await asked[2]!.answer();
    expect(pages.get(1000)).toBe(1000);
  });

  it("keeps at most twenty pages", async () => {
    const { fetch, answerAll } = server();
    const pages = new Pages(fetch);
    for (let page = 0; page < 30; page++) {
      pages.want(page * PAGE_SIZE, page * PAGE_SIZE + 10);
      await answerAll();
    }
    expect(pages.held).toBe(20);
    expect(pages.get(0)).toBeUndefined();
    expect(pages.get(2900)).toBe(2900);
  });

  it("drops everything after a write, and reuses only for going back", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 200 }));
    const { fetch, answerAll } = server();
    const pages = pagesFor("q=a", fetch, false);
    pages.want(0, 0);
    await answerAll();
    expect(pagesFor("q=a", fetch, true)).toBe(pages);
    await api.post("/plays", {});
    expect([pages.total, pages.held]).toEqual([null, 0]);
    expect(pagesFor("q=a", fetch, true)).not.toBe(pages);
  });

  it("stops after a failure until asked to try again", async () => {
    let calls = 0;
    const pages = new Pages<number>(async () => {
      calls++;
      throw new Error("no");
    });
    pages.want(0, 0);
    await Promise.resolve();
    await Promise.resolve();
    pages.want(0, 0);
    expect(calls).toBe(1);
    expect(pages.error).toBeInstanceOf(Error);
    pages.retry();
    expect(calls).toBe(2);
  });
});
