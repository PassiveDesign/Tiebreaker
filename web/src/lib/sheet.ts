// What a score sheet shows and adds up to, as layout.py adds it. Held to
// web/tests/cases/sheets.json.
import type { Layout, SheetRow, SheetSection } from "../api/types";
import { parse } from "./scores";

/** The cells of one seat: "<section>.<section repeat>.<row>.<row repeat>" to what was typed. */
export type Cells = Record<string, string>;

export type Repeats = Record<string, number>;

/** What decides which lines are shown. */
export interface Context {
  people: number;
  expansion_bgg_ids: number[];
  expansion_game_ids: string[];
}

export interface Line {
  address: string;
  row: SheetRow;
  label: string;
  /** Which copy of the section and of the line this is, from 0. */
  sectionRepeat: number;
  rowRepeat: number;
}

export interface Part {
  index: number;
  section: SheetSection;
  /** How many copies of the section are shown. */
  copies: number;
  lines: Line[];
}

const parts = (address: string) => address.split(".").map(Number) as [number, number, number, number];

/** Whether the conditions of a line are met. */
function wanted(row: SheetRow, context: Context): boolean {
  const games = row.show_with_games ?? [];
  if (row.show_with_expansions.length || games.length) {
    const used =
      row.show_with_expansions.some((id) => context.expansion_bgg_ids.includes(id)) ||
      games.some((id) => context.expansion_game_ids.includes(id));
    if (!used) return false;
  }
  if (row.min_players !== null && context.people < row.min_players) return false;
  return !(row.max_players !== null && row.max_players > 0 && context.people > row.max_players);
}

/** The sections as shown, each with its lines in order. A line that holds a cell is shown. */
export function lines(
  layout: Layout,
  context: Context,
  repeats: Repeats,
  cells: readonly Cells[],
): Part[] {
  const held = new Set<string>();
  const sectionMost = new Map<number, number>();
  const rowMost = new Map<string, number>();
  for (const seat of cells) {
    for (const [address, text] of Object.entries(seat)) {
      if (!text.trim()) continue;
      const [section, again, row, repeat] = parts(address);
      held.add(`${section}.${again}.${row}`);
      sectionMost.set(section, Math.max(sectionMost.get(section) ?? 0, again + 1));
      const line = `${section}.${again}.${row}`;
      rowMost.set(line, Math.max(rowMost.get(line) ?? 0, repeat + 1));
    }
  }
  return layout.sections.map((section, index) => {
    const copies = Math.max(1, repeats[String(index)] ?? 1, sectionMost.get(index) ?? 0);
    // The number that stands for "{row}" counts the copies of one line, across the section.
    const numbers = new Map<number, number>();
    const shown: Line[] = [];
    for (let again = 0; again < copies; again++) {
      section.rows.forEach((row, at) => {
        const line = `${index}.${again}.${at}`;
        if (!held.has(line) && !wanted(row, context)) return;
        const times = Math.max(1, repeats[line] ?? 1, rowMost.get(line) ?? 0);
        for (let repeat = 0; repeat < times; repeat++) {
          const number = (numbers.get(at) ?? 0) + 1;
          numbers.set(at, number);
          shown.push({
            address: `${line}.${repeat}`,
            row,
            label: row.label.replaceAll("{row}", String(number)),
            sectionRepeat: again,
            rowRepeat: repeat,
          });
        }
      });
    }
    return { index, section, copies, lines: shown };
  });
}

/** What one seat's cells add up to, or null when none of them has a number. */
export function total(layout: Layout, cells: Cells): number | null {
  // In whole thousandths, so that 1.1 and 2.2 make 3.3.
  let sum = 0;
  let found = false;
  for (const [address, text] of Object.entries(cells)) {
    const value = parse(text).total;
    if (value === null) continue;
    const [section, , row] = parts(address);
    const thousandths = Math.round(value * 1000);
    sum += layout.sections[section]?.rows[row]?.negative ? -Math.abs(thousandths) : thousandths;
    found = true;
  }
  return found ? sum / 1000 : null;
}

/** The same for one section alone. */
export function subtotal(layout: Layout, section: number, cells: Cells): number | null {
  return total(
    layout,
    Object.fromEntries(
      Object.entries(cells).filter(([address]) => parts(address)[0] === section),
    ),
  );
}
