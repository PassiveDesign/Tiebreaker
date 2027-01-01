// One line of a sheet being built, as a card that folds.
import { useState } from "react";

import type { GameRecord, SheetRow } from "../api/types";
import { Field } from "../forms/Field";
import { SWATCHES } from "../lib/sheetedit";

const KINDS: [SheetRow["type"], string][] = [
  ["number", "Number"],
  ["checkbox", "Tick"],
  ["radio", "Choose one person"],
];

export function LineEditor({
  row,
  name,
  expansions,
  onChange,
  onUp,
  onDown,
  onCopy,
  onRemove,
}: {
  row: SheetRow;
  /** What the line is called while it has no name. */
  name: string;
  expansions: readonly GameRecord[];
  onChange: (row: SheetRow) => void;
  onUp: () => void;
  onDown: () => void;
  onCopy: () => void;
  onRemove: () => void;
}) {
  const set = (more: Partial<SheetRow>) => onChange({ ...row, ...more });
  // A line without a name starts unfolded, and stays as the person leaves it.
  const [open] = useState(!row.label);
  const games = row.show_with_games ?? [];
  const uses = (game: GameRecord) =>
    games.includes(game.id) ||
    (game.bgg_id !== null && row.show_with_expansions.includes(game.bgg_id));

  function use(game: GameRecord, on: boolean) {
    const others = games.filter((id) => id !== game.id);
    const numbers = row.show_with_expansions.filter((id) => id !== game.bgg_id);
    const number = on && game.bgg_id !== null ? [game.bgg_id] : [];
    const id = on && game.bgg_id === null ? [game.id] : [];
    const next: SheetRow = { ...row, show_with_expansions: [...numbers, ...number] };
    if (others.length || id.length || row.show_with_games) {
      next.show_with_games = [...others, ...id];
    }
    onChange(next);
  }

  const box = (label: string, checked: boolean, change: (checked: boolean) => void) => (
    <label className="check-row">
      <input type="checkbox" checked={checked} onChange={(e) => change(e.target.checked)} />
      {label}
    </label>
  );
  const number = (label: string, value: number | null, change: (value: number | null) => void) => (
    <Field label={label}>
      {(props) => (
        <input
          {...props}
          type="number"
          min="0"
          inputMode="numeric"
          value={value ?? ""}
          onChange={(e) => change(e.target.value === "" ? null : Number(e.target.value))}
        />
      )}
    </Field>
  );
  const known = SWATCHES.some((swatch) => swatch.color === row.color);
  const title = row.label || name;

  return (
    <details className="seat" open={open}>
      <summary>
        {title}
      </summary>
      <div role="group" aria-label={title} className="line-editor">
        <Field label="Name of the line">
          {(props) => (
            <input
              {...props}
              maxLength={500}
              value={row.label}
              // A new name has no translations.
              onChange={(e) => set({ label: e.target.value, labels: {} })}
            />
          )}
        </Field>
        <fieldset className="swatches">
          <legend>Colour</legend>
          <label className="check-row">
            <input
              type="radio"
              checked={row.color === null}
              onChange={() => set({ color: null, text_color: null })}
            />
            None
          </label>
          {SWATCHES.map((swatch) => (
            <label key={swatch.color} className="check-row">
              <input
                type="radio"
                checked={row.color === swatch.color}
                onChange={() => set({ color: swatch.color, text_color: swatch.text_color })}
              />
              <span
                className="chip"
                style={{ background: swatch.color, color: swatch.text_color }}
              >
                {swatch.name}
              </span>
            </label>
          ))}
          {row.color !== null && !known ? (
            <label className="check-row">
              <input type="radio" checked readOnly />
              As imported
            </label>
          ) : null}
        </fieldset>
        <Field label="Counts">
          {(props) => (
            <select
              {...props}
              value={row.negative ? "minus" : "plus"}
              onChange={(e) => set({ negative: e.target.value === "minus" })}
            >
              <option value="plus">Plus: adds to the total</option>
              <option value="minus">Minus: counts against</option>
            </select>
          )}
        </Field>
        <Field label="Kind">
          {(props) => (
            <select
              {...props}
              value={row.type}
              onChange={(e) => {
                const type = e.target.value as SheetRow["type"];
                set({ type, value: type === "number" ? null : (row.value ?? "1") });
              }}
            >
              {KINDS.map(([type, words]) => (
                <option key={type} value={type}>
                  {words}
                </option>
              ))}
            </select>
          )}
        </Field>
        {row.type === "number" ? null : (
          <Field label="Points it is worth">
            {(props) => (
              <input
                {...props}
                inputMode="decimal"
                maxLength={50}
                value={row.value ?? ""}
                onChange={(e) => set({ value: e.target.value })}
              />
            )}
          </Field>
        )}
        {box("Can be added again", row.repeatable, (repeatable) => set({ repeatable }))}
        {box("Extra", row.is_extra, (is_extra) => set({ is_extra }))}
        {expansions.length ? (
          <fieldset>
            <legend>Only with these expansions</legend>
            {expansions.map((game) => (
              <div key={game.id}>{box(game.name, uses(game), (on) => use(game, on))}</div>
            ))}
          </fieldset>
        ) : null}
        <div className="pair">
          {number("From how many people", row.min_players, (min_players) => set({ min_players }))}
          {number("Up to how many people", row.max_players, (max_players) => set({ max_players }))}
        </div>
        <div className="actions">
          <button type="button" aria-label={`Move ${title} up`} onClick={onUp}>
            Up
          </button>
          <button type="button" aria-label={`Move ${title} down`} onClick={onDown}>
            Down
          </button>
          <button type="button" aria-label={`Duplicate ${title}`} onClick={onCopy}>
            Duplicate
          </button>
          <button type="button" aria-label={`Remove ${title}`} onClick={onRemove}>
            Remove
          </button>
        </div>
      </div>
    </details>
  );
}
