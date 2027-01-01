// One search field over a list of buttons: games, people, places and expansions.
import { useState, type FormEvent, type ReactNode } from "react";

import { fold } from "../lib/words";

export interface Choice {
  id: string;
  name: string;
  last_played_on?: string | null;
}

const SHOWN = 8;

/** Most recently played first, then by name. */
export function choices<T extends Choice>(items: readonly T[], query: string): T[] {
  const wanted = fold(query.trim());
  return items
    .filter((item) => fold(item.name).includes(wanted))
    .sort(
      (a, b) =>
        (b.last_played_on ?? "").localeCompare(a.last_played_on ?? "") ||
        a.name.localeCompare(b.name),
    );
}

export function Picker<T extends Choice>({
  label,
  items,
  onPick,
  onAdd,
}: {
  label: string;
  items: readonly T[];
  onPick: (item: T) => void;
  /** Offered when nothing has exactly the name typed. */
  onAdd?: (name: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [all, setAll] = useState(false);
  const found = choices(items, query);
  const typed = query.trim();
  const exact = found.some((item) => fold(item.name) === fold(typed));
  const shown = all ? found : found.slice(0, SHOWN);
  const pick = (item: T) => {
    setQuery("");
    onPick(item);
  };

  return (
    <div className="picker">
      <div className="field">
        <label>
          {label}
          <input
            type="search"
            autoComplete="off"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            // Enter would send the form around the picker.
            onKeyDown={(event) => {
              if (event.key === "Enter") event.preventDefault();
            }}
          />
        </label>
      </div>
      <ul className="choice-list" aria-label={`${label}: choices`}>
        {shown.map((item) => (
          <li key={item.id}>
            <button type="button" onClick={() => pick(item)}>
              {item.name}
            </button>
          </li>
        ))}
        {!all && found.length > SHOWN ? (
          <li>
            <button type="button" className="ghost" onClick={() => setAll(true)}>
              Show all {found.length}
            </button>
          </li>
        ) : null}
        {onAdd && typed && !exact ? (
          <li>
            <button
              type="button"
              onClick={() => {
                setQuery("");
                onAdd(typed);
              }}
            >
              Add “{typed}”
            </button>
          </li>
        ) : null}
      </ul>
    </div>
  );
}

export interface NewGameRules {
  cooperative: boolean;
  highest_wins: boolean;
  no_points: boolean;
}

const RULES: [string, string, NewGameRules][] = [
  ["high", "Highest score wins", { cooperative: false, highest_wins: true, no_points: false }],
  ["low", "Lowest score wins", { cooperative: false, highest_wins: false, no_points: false }],
  ["coop", "Co-operative", { cooperative: true, highest_wins: true, no_points: false }],
  ["none", "No points", { cooperative: false, highest_wins: true, no_points: true }],
];

/** How a new game is won. Not a form of its own: it sits inside others. */
export function NewGame({
  name,
  onAdd,
  onClose,
}: {
  name: string;
  onAdd: (rules: NewGameRules) => void;
  onClose: () => void;
}): ReactNode {
  const [chosen, setChosen] = useState("high");
  const add = (event: FormEvent) => {
    event.preventDefault();
    onAdd(RULES.find(([key]) => key === chosen)![2]);
  };
  return (
    <fieldset className="block">
      <legend>How is “{name}” won?</legend>
      {RULES.map(([key, words]) => (
        <label key={key} className="check-row">
          <input
            type="radio"
            name="new-game-rule"
            checked={chosen === key}
            onChange={() => setChosen(key)}
          />
          {words}
        </label>
      ))}
      <div className="actions">
        <button type="button" className="primary" onClick={add}>
          Add the game
        </button>
        <button type="button" onClick={onClose}>
          Cancel
        </button>
      </div>
    </fieldset>
  );
}
