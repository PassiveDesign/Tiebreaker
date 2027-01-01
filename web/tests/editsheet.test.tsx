// @vitest-environment jsdom
// Building a sheet: what is sent, an imported one saved unchanged, a copy and a stale save.
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, ApiError } from "../src/api/client";
import type { Layout, Records, Sheet } from "../src/api/types";
import { navigate } from "../src/router";
import { EditSheet } from "../src/screens/EditSheet";
import { Sheets } from "../src/screens/Sheets";
import file from "./cases/replica.json";
import { drawing, typeInto } from "./drawn";
import { records } from "./sample";

const imported = (file.changes as unknown as { type: string; data: Sheet | null }[])
  .filter((change) => change.type === "sheet" && change.data?.versions[0]?.layout.lang === "de")
  .at(-1)!.data!;
const layoutOf = (sheet: Sheet): Layout => sheet.versions.at(-1)!.layout;

const games: Records = {
  ...records,
  games: [
    ...records.games,
    { ...records.games[0]!, id: "x1", name: "Big Box", is_expansion: true, bgg_id: null },
  ],
};

let page: ReturnType<typeof drawing>;

beforeEach(() => {
  page = drawing();
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  vi.spyOn(api, "get").mockImplementation(async (path: string) =>
    path === "/records"
      ? (games as never)
      : path.startsWith("/sheets?")
        ? ({ sheets: [imported] } as never)
        : ({ sheet: imported } as never),
  );
});

afterEach(() => {
  page.done();
  vi.restoreAllMocks();
  navigate("/", { replace: true });
});

const button = (words: string) =>
  [...page.box.querySelectorAll("button")].find(
    (item) => item.textContent === words || item.getAttribute("aria-label") === words,
  )!;
const press = async (words: string) => act(async () => button(words).click());
const control = <T extends HTMLElement>(scope: ParentNode, label: string): T => {
  const found = [...scope.querySelectorAll("label")].find(
    (item) => item.textContent?.trim() === label,
  )!;
  return (found.querySelector("input") ?? (found as HTMLLabelElement).control) as T;
};
const line = (name: string) =>
  page.box.querySelector<HTMLElement>(`[role="group"][aria-label="${name}"]`)!;
const type = (scope: ParentNode, label: string, value: string) =>
  typeInto(control<HTMLInputElement>(scope, label), value);
const tickBox = async (scope: ParentNode, label: string) =>
  act(async () => control<HTMLInputElement>(scope, label).click());

describe("building a sheet", () => {
  it("sends a line of each kind", async () => {
    const post = vi.spyOn(api, "post").mockResolvedValue({} as never);
    navigate("/sheets/new?game=g1");
    await page.draw(createElement(EditSheet, { id: null }));
    await press("Save the sheet");
    expect(page.box.textContent).toContain("Give the sheet a name");
    await type(page.box, "Name of the sheet", "Mine");
    await type(page.box, "Name of group 1", "Main");
    await tickBox(page.box, "Show a subtotal");
    await type(line("Line 1"), "Name of the line", "Coins");
    await tickBox(line("Coins"), "Red");
    await tickBox(line("Coins"), "Can be added again");
    await press("Add a line to group 1");
    await type(line("Line 2"), "Name of the line", "Penalty");
    await typeInto(control<HTMLSelectElement>(line("Penalty"), "Counts"), "minus");
    await tickBox(line("Penalty"), "Extra");
    await press("Add a line to group 1");
    await type(line("Line 3"), "Name of the line", "Bonus");
    await typeInto(control<HTMLSelectElement>(line("Bonus"), "Kind"), "checkbox");
    await type(line("Bonus"), "Points it is worth", "x");
    await press("Save the sheet");
    expect(page.box.textContent).toContain("Give a number of points for Bonus");
    await type(line("Bonus"), "Points it is worth", "3");
    await tickBox(line("Bonus"), "Big Box");
    await press("Add a round");
    const round = page.box.querySelectorAll("fieldset.block")[1]!;
    await type(round, "At most how many rounds", "3");
    await type(line("Line 1"), "Name of the line", "Longest");
    await typeInto(control<HTMLSelectElement>(line("Longest"), "Kind"), "radio");
    await type(line("Longest"), "From how many people", "3");
    await press("Move Penalty up");
    await press("Save the sheet");

    const [path, body] = post.mock.calls[0] as [string, { layout: Layout; name: string }];
    expect(path).toBe("/sheets");
    expect(body).toMatchObject({ game_id: "g1", name: "Mine" });
    const [group, rounds] = body.layout.sections;
    expect(group).toMatchObject({ kind: "group", label: "Main", has_subtotal: true });
    expect(group!.rows.map((row) => row.label)).toEqual(["Penalty", "Coins", "Bonus"]);
    expect(group!.rows[0]).toMatchObject({ negative: true, is_extra: true, type: "number" });
    expect(group!.rows[1]).toMatchObject({
      color: "#b3261e",
      text_color: "#ffffff",
      repeatable: true,
      value: null,
    });
    expect(group!.rows[2]).toMatchObject({
      type: "checkbox",
      value: "3",
      show_with_games: ["x1"],
      show_with_expansions: [],
    });
    expect(rounds).toMatchObject({ kind: "round", max_repeat: 3 });
    expect(rounds!.rows[0]).toMatchObject({ type: "radio", value: "1", min_players: 3 });
  });

  it("keeps a new line open while it is typed into", async () => {
    navigate("/sheets/new?game=g1");
    await page.draw(createElement(EditSheet, { id: null }));
    await type(line("Line 1"), "Name of the line", "C");
    expect(page.box.querySelector("details")!.open).toBe(true);
  });

  it("sends an imported layout that was not changed as it was", async () => {
    const patch = vi.spyOn(api, "patch").mockResolvedValue({} as never);
    await page.draw(createElement(EditSheet, { id: imported.id }));
    expect(page.box.textContent).toContain("Plays already scored keep the sheet as it was.");
    await press("Save the sheet");
    expect(patch.mock.calls[0]).toEqual([
      `/sheets/${imported.id}`,
      { version: imported.version, name: imported.name, layout: layoutOf(imported) },
    ]);
  });

  it("drops the translations of a renamed line and keeps what the form does not show", async () => {
    const patch = vi.spyOn(api, "patch").mockResolvedValue({} as never);
    await page.draw(createElement(EditSheet, { id: imported.id }));
    const first = layoutOf(imported).sections[0]!.rows[0]!;
    expect(Object.keys(first.labels)).not.toHaveLength(0);
    await type(line(first.label), "Name of the line", "Renamed");
    await press("Save the sheet");
    const sent = (patch.mock.calls[0]![1] as { layout: Layout }).layout;
    expect(sent.sections[0]!.rows[0]).toEqual({ ...first, label: "Renamed", labels: {} });
    expect(sent.lang).toBe("de");
  });

  it("offers theirs when somebody saved first", async () => {
    const current = { ...imported, version: 9, name: "Their name" };
    const patch = vi
      .spyOn(api, "patch")
      .mockRejectedValueOnce(new ApiError(409, "stale_version", "x", [], { current }))
      .mockResolvedValue({} as never);
    await page.draw(createElement(EditSheet, { id: imported.id }));
    await press("Save the sheet");
    expect(page.box.textContent).toContain("Somebody changed it first");
    await press("Load theirs");
    await press("Save the sheet");
    expect(patch.mock.calls[1]![1]).toMatchObject({ version: 9, name: "Their name" });
  });

  it("copies the latest layout to another game", async () => {
    const post = vi.spyOn(api, "post").mockResolvedValue({} as never);
    await page.draw(createElement(Sheets, { game: "g1" }));
    await press("Copy to another game");
    const other = [...document.querySelectorAll("dialog button")].find(
      (item) => item.textContent === "Together",
    ) as HTMLElement;
    await act(async () => other.click());
    expect(post).toHaveBeenCalledWith("/sheets", {
      game_id: "g2",
      name: imported.name,
      layout: layoutOf(imported),
    });
  });
});
