// Changing a layout being built. Every key the form does not show is carried along.
import type { Layout, SheetRow, SheetSection } from "../api/types";
import { chip } from "./colours";
import { parse } from "./scores";

const COLOURS: [string, string][] = [
  ["Red", "#b3261e"],
  ["Orange", "#e8710a"],
  ["Yellow", "#f2c500"],
  ["Green", "#1b7f4d"],
  ["Teal", "#0f7c86"],
  ["Sky", "#7cc4f5"],
  ["Blue", "#1f5fd0"],
  ["Purple", "#6f3fb5"],
  ["Pink", "#f4a6c6"],
  ["Brown", "#7a4a24"],
  ["Grey", "#9a9aa2"],
  ["Black", "#000000"],
];

export const SWATCHES = COLOURS.map(([name, color]) => ({
  name,
  color,
  text_color: chip(color, null)!.color,
}));

export const newRow = (): SheetRow => ({
  label: "",
  labels: {},
  type: "number",
  value: null,
  negative: false,
  repeatable: false,
  is_extra: false,
  color: null,
  text_color: null,
  show_with_expansions: [],
  min_players: null,
  max_players: null,
});

export const newSection = (kind: SheetSection["kind"]): SheetSection => ({
  kind,
  label: "",
  max_repeat: null,
  has_subtotal: false,
  hide_label: false,
  is_extra: false,
  rows: [newRow()],
});

export const newLayout = (): Layout => ({
  format: 1,
  lang: null,
  score_type: "bestTotalWins",
  sections: [newSection("group")],
});

/** The list with one item moved up or down, as it is at either end. */
export function moved<T>(list: readonly T[], at: number, by: -1 | 1): T[] {
  const next = [...list];
  const to = at + by;
  if (to < 0 || to >= next.length) return next;
  [next[at], next[to]] = [next[to]!, next[at]!];
  return next;
}

/** What has to be put right before saving, or "". */
export function unfit(name: string, layout: Layout): string {
  if (!name.trim()) return "Give the sheet a name";
  const rows = layout.sections.flatMap((section) => section.rows);
  if (!rows.length) return "Add at least one line";
  const without = rows.find((row) => row.type !== "number" && parse(row.value).total === null);
  if (without) return `Give a number of points for ${without.label || "each tick and choice"}`;
  return "";
}
