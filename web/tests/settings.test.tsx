// @vitest-environment jsdom
// Settings: the way to the import and the lists, the backups and the two downloads.
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "../src/api/client";
import { link } from "../src/local/link";
import { syncStatus } from "../src/local/sync";
import { attentionWords } from "../src/parts/Backups";
import { Settings } from "../src/screens/Settings";
import { drawing } from "./drawn";

vi.mock("../src/session", () => {
  const me = { id: "u1", username: "one", display_name: "One", is_admin: false };
  return { useSession: () => ({ user: me, users: [me], version: "0.2.0" }) };
});

let page: ReturnType<typeof drawing>;

beforeEach(() => {
  page = drawing();
});

afterEach(() => {
  page.done();
  vi.restoreAllMocks();
});

const status = {
  running: false,
  last: { name: "n", kind: "asked", made_at: "2026-01-01T00:00:00Z", bytes: 5000, plays: 1, games: 2 },
  kept: 3,
  damaged: [],
  problem: null,
  attention: "" as const,
  next_at: "2026-01-02T03:30:00Z",
  time_zone: "UTC",
};

describe("settings", () => {
  it("offers the import, the lists, backups and export", async () => {
    vi.spyOn(api, "get").mockResolvedValue(status as never);
    await page.draw(createElement(Settings));
    const links = [...page.box.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(links).toEqual(
      expect.arrayContaining([
        "/import",
        "/records",
        "/api/v1/export/everything.json",
        "/api/v1/export/plays.csv",
      ]),
    );
    expect(page.box.textContent).toContain("1 play, 2 games");
    expect(page.box.textContent).toContain("Back up now");
  });

  it("says when backups need a look", () => {
    expect(attentionWords({ ...status, attention: "failed" })).toBe("The last backup failed");
    const old = { ...status, attention: "old" as const };
    expect(attentionWords(old, Date.parse("2026-01-04T00:00:00Z"))).toContain("3 days old");
  });
});

describe("this phone", () => {
  it("says what waits before signing out", async () => {
    vi.spyOn(api, "get").mockResolvedValue(status as never);
    await page.draw(createElement(Settings));
    expect(page.box.textContent).toContain("This phone");
    expect(page.box.textContent).toContain("0 waiting, 0 not accepted");
    expect(page.box.textContent).toContain("Sync now");
  });

  it("disables what needs the server", async () => {
    link.set("offline");
    await page.draw(createElement(Settings));
    const disabled = [...page.box.querySelectorAll("button:disabled")].map((b) => b.textContent);
    expect(disabled).toEqual(
      expect.arrayContaining(["Import from BG Stats", "Everything, as JSON", "Sign out"]),
    );
    link.reset();
  });
});
