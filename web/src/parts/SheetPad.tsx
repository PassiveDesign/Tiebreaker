// Scoring on a sheet: section by section, each line with one large cell for each person.
import { useState } from "react";

import type { GameRecord, Layout } from "../api/types";
import { lines, subtotal, type Cells, type Line, type Part, type Repeats } from "../lib/sheet";
import { Pad } from "./Pad";
import { LineName } from "./SheetLine";

export interface PadSeat {
  key: string;
  name: string;
  cells: Cells;
}

export interface CellChange {
  seat: string;
  address: string;
  /** "" clears the cell. */
  text: string;
}

/** How often a round can be used when its sheet does not say. */
const MOST = 50;

interface Table {
  layout: Layout;
  repeats: Repeats;
  seats: readonly PadSeat[];
  games: readonly GameRecord[];
  expansions: readonly string[];
}

/** The parts of a sheet as they are shown for this table. */
function shownParts({ layout, repeats, seats, games, expansions }: Table): Part[] {
  const context = {
    people: seats.length,
    expansion_game_ids: [...expansions],
    expansion_bgg_ids: games.flatMap((game) =>
      expansions.includes(game.id) && game.bgg_id !== null ? [game.bgg_id] : [],
    ),
  };
  const cells = seats.map((seat) => seat.cells);
  return lines(layout, context, repeats, cells);
}

/** Whether nobody has anything in a cell whose address begins like this. */
const blank = (seats: readonly PadSeat[], prefix: string) =>
  seats.every((seat) =>
    Object.entries(seat.cells).every(
      ([address, text]) => !address.startsWith(prefix) || !text.trim(),
    ),
  );

export function SheetPad({
  onCell,
  onRepeats,
  hidden,
  ...table
}: Table & {
  onCell: (changes: CellChange[]) => void;
  onRepeats: (repeats: Repeats) => void;
  hidden: boolean;
}) {
  const { layout, repeats, seats, games } = table;
  const [open, setOpen] = useState<{ seat: string; address: string } | null>(null);
  const parts = shownParts(table);
  /** The number cells in the order "Next" takes them: each person, then the next line. */
  const order = parts.flatMap((part) =>
    part.lines
      .filter((line) => line.row.type === "number")
      .flatMap((line) => seats.map((seat) => ({ seat: seat.key, address: line.address }))),
  );
  const put = (seat: string, address: string, text: string) => onCell([{ seat, address, text }]);
  const held = open && seats.find((seat) => seat.key === open.seat);

  function next() {
    const at = order.findIndex(
      (cell) => cell.seat === open!.seat && cell.address === open!.address,
    );
    setOpen(order[at + 1] ?? null);
  }

  function cell(line: Line, seat: PadSeat, label: string) {
    const text = seat.cells[line.address] ?? "";
    const value = line.row.value ?? "1";
    const said = `${label} of ${seat.name}`;
    if (line.row.type === "checkbox") {
      return (
        <label className="cell">
          <span>{seat.name}</span>
          <input
            type="checkbox"
            aria-label={said}
            checked={text !== ""}
            onChange={(e) => put(seat.key, line.address, e.target.checked ? value : "")}
          />
        </label>
      );
    }
    if (line.row.type === "radio") {
      // One person at a time; pressed again, nobody.
      const on = text !== "";
      const choose = () =>
        onCell(
          seats.map((other) => ({
            seat: other.key,
            address: line.address,
            text: other.key === seat.key && !on ? value : "",
          })),
        );
      return (
        <button type="button" className="cell" aria-pressed={on} aria-label={said} onClick={choose}>
          {seat.name}
          {on ? ` ✓ ${text}` : ""}
        </button>
      );
    }
    const mine = open?.seat === seat.key && open.address === line.address;
    return (
      <label className={mine ? "cell chosen" : "cell"}>
        <span>{seat.name}</span>
        <input
          className="score"
          aria-label={said}
          inputMode="none"
          autoComplete="off"
          maxLength={500}
          value={text}
          onFocus={() => setOpen({ seat: seat.key, address: line.address })}
          onChange={(e) => put(seat.key, line.address, e.target.value)}
        />
      </label>
    );
  }

  function section({ section: found, index, copies, lines: shown }: Part) {
    const round = found.kind === "round";
    const most = found.max_repeat && found.max_repeat > 0 ? found.max_repeat : MOST;
    const heading = (copy: number) => (round ? `${found.label || "Round"} ${copy + 1}` : found.label);
    const drop = () => {
      // Its lines' repeats go with the round.
      const gone = `${index}.${copies - 1}.`;
      const kept = Object.entries(repeats).filter(([key]) => !key.startsWith(gone));
      onRepeats({ ...Object.fromEntries(kept), [index]: copies - 1 });
    };
    return (
      <section key={index} className="block sheet-section">
        {found.is_extra ? <p className="muted">extra</p> : null}
        {Array.from({ length: copies }, (_, copy) => (
          <div key={copy} className="sheet-copy">
            {round || (found.label && !found.hide_label) ? <h3>{heading(copy)}</h3> : null}
            {shown
              .filter((line) => line.sectionRepeat === copy)
              .map((line) => {
                const title = line.rowRepeat
                  ? `${line.label} (${line.rowRepeat + 1})`
                  : line.label;
                const name = round ? `${title}, ${heading(copy)}` : title;
                const prefix = line.address.slice(0, line.address.lastIndexOf("."));
                const times = shown.filter((other) =>
                  other.address.startsWith(`${prefix}.`),
                ).length;
                return (
                  <div key={line.address} className="sheet-line" role="group" aria-label={name}>
                    <LineName label={title} row={line.row} games={games} />
                    <div className="cells">
                      {seats.map((seat) => (
                        <div key={seat.key}>{cell(line, seat, name)}</div>
                      ))}
                    </div>
                    {line.row.repeatable && line.rowRepeat === times - 1 ? (
                      <div className="actions">
                        <button
                          type="button"
                          onClick={() => onRepeats({ ...repeats, [prefix]: times + 1 })}
                        >
                          Add a line
                        </button>
                        {times > 1 && blank(seats, line.address) ? (
                          <button
                            type="button"
                            onClick={() => onRepeats({ ...repeats, [prefix]: times - 1 })}
                          >
                            Remove the empty line
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })}
          </div>
        ))}
        {round ? (
          <div className="actions">
            <button
              type="button"
              disabled={copies >= most}
              onClick={() => onRepeats({ ...repeats, [index]: copies + 1 })}
            >
              Add a round
            </button>
            {copies > 1 && blank(seats, `${index}.${copies - 1}.`) ? (
              <button type="button" onClick={drop}>
                Remove the empty round
              </button>
            ) : null}
          </div>
        ) : null}
        {found.has_subtotal && !hidden ? (
          <dl className="cells" aria-label={`Subtotals of ${found.label || "this part"}`}>
            {seats.map((seat) => (
              <div key={seat.key}>
                <dt>Subtotal of {seat.name}</dt>
                <dd>{subtotal(layout, index, seat.cells) ?? "–"}</dd>
              </div>
            ))}
          </dl>
        ) : null}
      </section>
    );
  }

  return (
    <div className="sheet">
      {parts.map(section)}
      {open && held ? (
        <div className="pad-stuck">
          <Pad
            name={held.name}
            value={held.cells[open.address] ?? ""}
            onChange={(text) => put(open.seat, open.address, text)}
            next="Next"
            onNext={next}
          />
          <button type="button" onClick={() => setOpen(null)}>
            Close the keys
          </button>
        </div>
      ) : null}
    </div>
  );
}
