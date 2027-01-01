import { afterEach, describe, expect, it, vi } from "vitest";

import { arrivedByBack, match, navigate, onPopState, parseRoute } from "../src/router";

afterEach(() => vi.unstubAllGlobals());

function browser() {
  const location = { pathname: "/", search: "" };
  const main = { scrollTop: 0 };
  const states: unknown[] = [];
  const go = (url: string) => {
    const [pathname = "/", search] = url.split("?");
    location.pathname = pathname;
    location.search = search ? `?${search}` : "";
  };
  vi.stubGlobal("window", {
    location,
    history: {
      pushState: (state: unknown, _: string, url: string) => {
        states.push(state);
        go(url);
      },
      replaceState: (_: unknown, __: string, url: string) => go(url),
    },
  });
  vi.stubGlobal("document", { querySelector: () => main });
  vi.stubGlobal("requestAnimationFrame", (step: () => void) => step());
  return { location, main, states, go };
}

describe("router", () => {
  it("splits a path from its query", () => {
    const route = parseRoute("/collection/?q=a%20b&owner=shared");
    expect(route.path).toBe("/collection");
    expect(route.query.get("q")).toBe("a b");
    expect(parseRoute("/").path).toBe("/");
  });

  it("matches patterns", () => {
    expect(match("/title/:id", "/title/abc")).toEqual({ id: "abc" });
    expect(match("/title/:id", "/title/")).toBeNull();
    expect(match("/title/:id", "/title/a/b")).toBeNull();
    expect(match("/title/:id", "/title/%E0%A4%A")).toBeNull();
    expect(match("/", "/")).toEqual({});
    expect(match("/bin", "/more")).toBeNull();
  });

  it("starts a new page at the top and puts the old one back where it was", () => {
    const { location, main, go } = browser();
    main.scrollTop = 300;
    navigate("/collection");
    expect([location.pathname, main.scrollTop, arrivedByBack()]).toEqual(["/collection", 0, false]);
    main.scrollTop = 900;
    navigate("/title/x");
    main.scrollTop = 40;
    go("/collection");
    onPopState({ entry: 1 });
    expect([main.scrollTop, arrivedByBack()]).toEqual([900, true]);
  });

  it("replaces without adding to the history", () => {
    const { location, states } = browser();
    navigate("/collection?q=a", { replace: true });
    expect(location.search).toBe("?q=a");
    expect(states).toEqual([]);
  });
});
