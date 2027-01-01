// @vitest-environment jsdom
// The picker: the order, the search without marks, and "Add".
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { choices, Picker } from "../src/parts/Picker";
import { drawing, typeInto } from "./drawn";

let page: ReturnType<typeof drawing>;

beforeEach(() => {
  page = drawing();
});

afterEach(() => page.done());

const items = [
  { id: "1", name: "Æble", last_played_on: "2025-01-01" },
  { id: "2", name: "Zoo", last_played_on: "2026-01-01" },
  { id: "3", name: "Bingo", last_played_on: null },
];

const buttons = () => [...page.box.querySelectorAll("button")].map((button) => button.textContent);

describe("picker", () => {
  it("puts the latest first, then by name, and searches without marks", () => {
    expect(choices(items, "").map((item) => item.id)).toEqual(["2", "1", "3"]);
    expect(choices(items, "AEB").map((item) => item.id)).toEqual(["1"]);
  });

  it("offers to add a name nothing has", async () => {
    const add = vi.fn();
    const pick = vi.fn();
    await page.draw(createElement(Picker, { label: "Game", items, onPick: pick, onAdd: add }));
    const input = page.box.querySelector("input")!;
    await typeInto(input, "zoo");
    expect(buttons()).toEqual(["Zoo"]);
    await typeInto(input, "Zo");
    expect(buttons()).toEqual(["Zoo", "Add “Zo”"]);
    await act(async () => page.box.querySelectorAll("button")[1]!.click());
    expect(add).toHaveBeenCalledWith("Zo");
    await act(async () => page.box.querySelector("button")!.click());
    expect(pick).toHaveBeenCalledWith(items[1]);
  });
});
