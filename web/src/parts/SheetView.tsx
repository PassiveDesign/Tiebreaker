// A filled sheet, read only, from the version the play was scored with.
import type { GameRecord, PlayReply } from "../api/types";
import { seatName } from "../lib/playform";
import { lines, subtotal, type Cells } from "../lib/sheet";
import { LineName } from "./SheetLine";

function Values({ of }: { of: { name: string; value: string | number }[] }) {
  return (
    <dl className="cells">
      {of.map((cell, at) => (
        <div key={at}>
          <dt>{cell.name}</dt>
          <dd>{cell.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function SheetView({ reply, games }: { reply: PlayReply; games: readonly GameRecord[] }) {
  const { play, sheet } = reply;
  if (!sheet) return null;
  const { layout } = sheet;
  const cellsOf = (seat: string | null): Cells =>
    Object.fromEntries(
      play.cells
        .filter((cell) => cell.play_player_id === seat)
        .map((cell) => [cell.cell, cell.value_text]),
    );
  const seats = play.players.map((seat) => ({
    name: seatName(reply, seat),
    cells: cellsOf(seat.id),
  }));
  const unmatched = play.cells.filter((cell) => cell.play_player_id === null);
  const context = {
    people: seats.length,
    expansion_bgg_ids: sheet.expansion_bgg_ids,
    expansion_game_ids: play.expansions.map((used) => used.game_id),
  };
  const parts = lines(layout, context, play.sheet_repeats ?? {}, [
    ...seats.map((seat) => seat.cells),
    cellsOf(null),
  ]);
  const all = parts.flatMap((part) => part.lines);

  return (
    <section className="block sheet" aria-label="The sheet">
      <h2>{sheet.name}</h2>
      {parts.map(({ section, index, copies, lines: shown }) => (
        <section key={index} className="sheet-section">
          {section.is_extra ? <p className="muted">extra</p> : null}
          {Array.from({ length: copies }, (_, copy) => (
            <div key={copy} className="sheet-copy">
              {section.kind === "round" ? (
                <h3>
                  {section.label || "Round"} {copy + 1}
                </h3>
              ) : section.label && !section.hide_label ? (
                <h3>{section.label}</h3>
              ) : null}
              {shown
                .filter((line) => line.sectionRepeat === copy)
                .map((line) => (
                  <div key={line.address} className="sheet-line" data-address={line.address}>
                    <LineName label={line.label} row={line.row} games={games} />
                    <Values
                      of={seats.map((seat) => {
                        const text = seat.cells[line.address];
                        const ticked = line.row.type !== "number" && text !== undefined;
                        return { name: seat.name, value: ticked ? `✓ ${text}` : (text ?? "–") };
                      })}
                    />
                  </div>
                ))}
            </div>
          ))}
          {section.has_subtotal ? (
            <>
              <p className="muted">Subtotal</p>
              <Values
                of={seats.map((seat) => ({
                  name: seat.name,
                  value: subtotal(layout, index, seat.cells) ?? "–",
                }))}
              />
            </>
          ) : null}
        </section>
      ))}
      {unmatched.length ? (
        <section className="sheet-section">
          <h3>Not matched to anybody in this play</h3>
          <ul>
            {unmatched.map((cell, at) => (
              <li key={at}>
                {all.find((line) => line.address === cell.cell)?.label ?? "Line"}: {cell.value_text}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </section>
  );
}
