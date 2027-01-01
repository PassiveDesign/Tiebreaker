// What a sheet shows and adds up to: the cases the server is held to as well.
import { describe, expect, it } from "vitest";

import type { Layout } from "../src/api/types";
import { lines, subtotal, total, type Cells } from "../src/lib/sheet";
import cases from "./cases/sheets.json";

describe("a score sheet", () => {
  for (const found of cases) {
    it(found.name, () => {
      const layout = found.layout as Layout;
      const cells = found.cells as unknown as Cells[];
      const context = {
        people: found.people,
        expansion_bgg_ids: found.expansion_bgg_ids,
        expansion_game_ids: found.expansion_game_ids,
      };
      const repeats = found.repeats as Record<string, number>;
      const shown = lines(layout, context, repeats, cells).flatMap((part) => part.lines);
      expect(shown.map((line) => line.address)).toEqual(found.visible);
      if (found.labels) expect(shown.map((line) => line.label)).toEqual(found.labels);
      expect(cells.map((seat) => total(layout, seat))).toEqual(found.totals);
      for (const [section, expected] of Object.entries(found.subtotals ?? {})) {
        expect(cells.map((seat) => subtotal(layout, Number(section), seat))).toEqual(expected);
      }
    });
  }
});
