// The sheet of a play being scored or corrected.
import type { GameRecord } from "../api/types";
import { withCells, type PlayDraft } from "../lib/playform";
import { SheetPad } from "./SheetPad";

export function SheetScoring({
  draft,
  games,
  hidden = false,
  onChange,
}: {
  draft: PlayDraft;
  games: readonly GameRecord[];
  hidden?: boolean;
  onChange: (draft: PlayDraft) => void;
}) {
  if (!draft.sheet) return null;
  return (
    <SheetPad
      layout={draft.sheet.layout}
      repeats={draft.repeats ?? {}}
      seats={draft.seats.map((seat) => ({
        key: seat.key,
        name: seat.name,
        cells: seat.cells ?? {},
      }))}
      games={games}
      expansions={draft.expansions}
      hidden={hidden}
      onCell={(changes) => onChange(withCells(draft, changes))}
      onRepeats={(repeats) => onChange({ ...draft, repeats })}
    />
  );
}
