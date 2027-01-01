// @vitest-environment jsdom
// A filled sheet as imported: every feature of the export's layout is shown (acceptance 3).
// The two plays are the server's replies for tests/exports.py full_sheet().
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { GameRecord, PlayReply } from "../src/api/types";
import { SheetView } from "../src/parts/SheetView";
import file from "./cases/replica.json";
import { drawing } from "./drawn";

const replies = file.replies as unknown as { path: string; reply: PlayReply }[];
const filled = replies
  .map((found) => found.reply)
  .filter((reply) => reply.play && reply.sheet?.layout.lang === "de");
const withExpansion = filled.find((reply) => reply.play.expansions.length)!;
const without = filled.find((reply) => !reply.play.expansions.length)!;

const expansion = {
  id: withExpansion.play.expansions[0]!.game_id,
  name: "Sheet Expansion",
  bgg_id: withExpansion.sheet!.expansion_bgg_ids[0]!,
} as GameRecord;

let page: ReturnType<typeof drawing>;

beforeEach(() => {
  page = drawing();
});

afterEach(() => page.done());

const draw = (reply: PlayReply) =>
  page.draw(createElement(SheetView, { reply, games: [expansion] }));

const line = (address: string) => page.box.querySelector(`[data-address="${address}"]`);
const addresses = () =>
  [...page.box.querySelectorAll("[data-address]")].map((item) => item.getAttribute("data-address"));
const values = (address: string) =>
  [...line(address)!.querySelectorAll("dd")].map((item) => item.textContent);
const chipOf = (address: string) => line(address)!.querySelector<HTMLElement>(".chip")?.style;

describe("an imported sheet", () => {
  it("shows every feature", async () => {
    await draw(withExpansion);
    const text = page.box.textContent!;
    // Labels in the sheet's language, and a numbered one.
    expect(line("0.0.0.0")!.textContent).toContain("Line One (de)");
    expect(line("1.0.0.0")!.textContent).toContain("1. (de)");
    expect(line("1.1.0.0")!.textContent).toContain("2. (de)");
    // A minus line, and "extra" on a line and on the round.
    expect(line("0.0.1.0")!.textContent).toContain("− counts against");
    expect(values("0.0.1.0")).toEqual(["4", "-2", "–"]);
    expect(line("0.0.3.0")!.textContent).toContain("extra");
    expect([...page.box.querySelectorAll(".sheet-section > p")].map((p) => p.textContent)).toContain(
      "extra",
    );
    // Both repeats, with the empty ones.
    expect(addresses()).toContain("0.0.2.1");
    expect(values("0.0.2.1")).toEqual(["–", "–", "–"]);
    expect(addresses().filter((a) => a!.startsWith("1."))).toEqual([
      "1.0.0.0",
      "1.1.0.0",
      "1.2.0.0",
    ]);
    expect(values("1.2.0.0")).toEqual(["–", "–", "–"]);
    // The conditions: with the expansion, from three people, not up to two.
    expect(line("0.0.4.0")!.textContent).toContain("with Sheet Expansion");
    expect(addresses()).toContain("0.0.5.0");
    expect(addresses()).not.toContain("0.0.6.0");
    // A tick by two people, a choice by one, a sum and a zero.
    expect(values("0.0.7.0").filter((value) => value === "✓ 3")).toHaveLength(2);
    expect(values("0.0.8.0").filter((value) => value === "✓ 5")).toHaveLength(1);
    expect(values("0.0.0.0")).toEqual(["10+5", "20", "0"]);
    // Colours: as given, without "#", and one that cannot be read.
    expect(chipOf("0.0.0.0")!.background).toBe("rgb(27, 127, 77)");
    expect(chipOf("0.0.0.0")!.color).toBe("rgb(255, 255, 255)");
    expect(text).toContain("Sheet 1");
    const colours = [...page.box.querySelectorAll<HTMLElement>(".chip")].map(
      (item) => item.style.background,
    );
    expect(colours).toContain("rgb(170, 51, 17)");
  });

  it("leaves out what the table does not meet, and names what nobody matches", async () => {
    await draw(without);
    expect(addresses()).not.toContain("0.0.4.0");
    expect(addresses()).not.toContain("0.0.5.0");
    expect(addresses()).toContain("0.0.6.0");
    expect(page.box.textContent).toContain("Not matched to anybody in this play");
    expect(page.box.querySelector("li")!.textContent).toBe("Line One (de): 0");
  });
});
