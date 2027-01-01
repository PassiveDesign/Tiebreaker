import { afterEach, describe, expect, it, vi } from "vitest";

import { applyTheme, getChoice, resolveMode, setChoice } from "../src/theme";

function browser(prefersLight: boolean) {
  const stored = new Map<string, string>();
  const dataset: Record<string, string> = {};
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  });
  vi.stubGlobal("window", { matchMedia: () => ({ matches: prefersLight }) });
  vi.stubGlobal("document", { documentElement: { dataset }, querySelector: () => null });
  vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "" }));
  return dataset;
}

afterEach(() => vi.unstubAllGlobals());

describe("theme", () => {
  it("follows the system unless a mode was chosen", () => {
    expect(resolveMode("system", true)).toBe("light");
    expect(resolveMode("system", false)).toBe("dark");
    expect(resolveMode("dark", true)).toBe("dark");
    expect(resolveMode("light", false)).toBe("light");
  });

  it("sets the violet accent and keeps the choice", () => {
    const dataset = browser(true);
    applyTheme();
    expect(dataset).toEqual({ accent: "violet", mode: "light" });
    setChoice("dark");
    expect(dataset.mode).toBe("dark");
    expect(getChoice()).toBe("dark");
  });

  it("still works when storage is refused", () => {
    browser(false);
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("refused");
      },
      setItem: () => {
        throw new Error("refused");
      },
    });
    expect(getChoice()).toBe("system");
    expect(() => setChoice("light")).not.toThrow();
  });
});
