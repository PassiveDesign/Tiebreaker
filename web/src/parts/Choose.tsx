// Choosing games, people, places and expansions, and adding one on the spot.
import { useState } from "react";

import { messageOf } from "../api/client";
import type { AdditionType, GameRecord, Records } from "../api/types";
import { newId } from "../lib/id";
import { saveRecord } from "../local/add";
import { useSession } from "../session";
import { ErrorNote } from "./ErrorNote";
import { NewGame, Picker } from "./Picker";

/** Add a record on this phone, and say what went wrong when that fails. */
function useAdd({ reload, onAdding }: Common) {
  const { user } = useSession();
  const [problem, setProblem] = useState("");
  /** The new record's id, or undefined when it could not be added. */
  async function add(
    type: Exclude<AdditionType, "play">,
    data: { name: string } & Record<string, unknown>,
  ): Promise<string | undefined> {
    setProblem("");
    onAdding?.(true);
    const id = newId();
    try {
      await saveRecord({ type, id, data, user_id: user.id, label: data.name });
      reload();
      return id;
    } catch (error) {
      setProblem(messageOf(error));
      return undefined;
    } finally {
      onAdding?.(false);
    }
  }
  return { add, problem };
}

interface Common {
  records: Records;
  reload: () => void;
  /** Told when a new record is on its way, and when it is kept. */
  onAdding?: (adding: boolean) => void;
}

/** A game just made, as the records will soon show it. */
const madeGame = (id: string, name: string, rules: object): GameRecord => ({
  id,
  name,
  version: 0,
  plays: 0,
  last_played_on: null,
  cooperative: false,
  highest_wins: true,
  no_points: false,
  is_expansion: false,
  as_expansion: 0,
  bgg_id: null,
  ...rules,
});

export function GameChoice({
  value,
  onChoose,
  ...common
}: Common & { value: string | null; onChoose: (game: GameRecord) => void }) {
  const { records } = common;
  const { add, problem } = useAdd(common);
  const [naming, setNaming] = useState("");
  const [open, setOpen] = useState(false);
  const chosen = records.games.find((game) => game.id === value);

  if (chosen && !open) {
    return (
      <div className="check-row">
        <span>
          Game: <b>{chosen.name}</b>
        </span>
        <button type="button" onClick={() => setOpen(true)}>
          Change the game
        </button>
      </div>
    );
  }
  const pick = (game: GameRecord) => {
    setOpen(false);
    setNaming("");
    onChoose(game);
  };
  return (
    <>
      <Picker label="Game" items={records.games} onPick={pick} onAdd={setNaming} />
      {naming ? (
        <NewGame
          name={naming}
          onClose={() => setNaming("")}
          onAdd={(rules) =>
            void add("game", { name: naming, ...rules }).then(
              (id) => id && pick(madeGame(id, naming, rules)),
            )
          }
        />
      ) : null}
      <ErrorNote message={problem} />
    </>
  );
}

/** Named players, and logins that have no player yet. */
export function PersonChoice({
  taken,
  onChoose,
  label = "Add a person",
  ...common
}: Common & {
  taken: readonly (string | null)[];
  onChoose: (id: string, name: string) => void;
  label?: string;
}) {
  const { users } = useSession();
  const { records } = common;
  const { add, problem } = useAdd(common);
  const tied = new Set(records.players.map((player) => player.user_id));
  const logins = users
    .filter((user) => !tied.has(user.id))
    .map((user) => ({ id: `user:${user.id}`, name: user.display_name }));
  const people = records.players.filter(
    (player) => !player.is_anonymous && !taken.includes(player.id),
  );

  const make = (body: { name: string; user_id?: string }) =>
    void add("player", body).then((id) => id && onChoose(id, body.name));

  return (
    <>
      <Picker
        label={label}
        items={[...people, ...logins]}
        onPick={(item) => {
          if (item.id.startsWith("user:")) {
            make({ name: item.name, user_id: item.id.slice(5) });
          } else onChoose(item.id, item.name);
        }}
        onAdd={(name) => make({ name })}
      />
      <ErrorNote message={problem} />
    </>
  );
}

export function PlaceChoice({
  value,
  onChoose,
  ...common
}: Common & { value: string | null; onChoose: (id: string | null) => void }) {
  const { records } = common;
  const { add, problem } = useAdd(common);
  const [open, setOpen] = useState(false);
  const chosen = records.places.find((place) => place.id === value);
  if (!open) {
    return (
      <div className="check-row">
        <span>
          Place: <b>{chosen?.name ?? "not said"}</b>
        </span>
        <button type="button" onClick={() => setOpen(true)}>
          Change the place
        </button>
        {value ? (
          <button type="button" onClick={() => onChoose(null)}>
            No place
          </button>
        ) : null}
      </div>
    );
  }
  const pick = (id: string) => {
    setOpen(false);
    onChoose(id);
  };
  return (
    <>
      <Picker
        label="Place"
        items={records.places}
        onPick={(place) => pick(place.id)}
        onAdd={(name) =>
          void add("place", { name }).then((id) => id && pick(id))
        }
      />
      <ErrorNote message={problem} />
    </>
  );
}

export function ExpansionChoice({
  game,
  value,
  onChange,
  ...common
}: Common & { game: string | null; value: string[]; onChange: (ids: string[]) => void }) {
  const { records } = common;
  const { add, problem } = useAdd(common);
  const [open, setOpen] = useState(false);
  const names = new Map(records.games.map((item) => [item.id, item.name]));
  const known = records.games.filter(
    (item) =>
      (item.is_expansion || item.as_expansion > 0) && item.id !== game && !value.includes(item.id),
  );
  const pick = (id: string) => onChange([...value, id]);
  return (
    <fieldset className="block">
      <legend>Expansions</legend>
      {value.map((id) => (
        <div key={id} className="check-row">
          <span>{names.get(id) ?? "…"}</span>
          <button type="button" onClick={() => onChange(value.filter((other) => other !== id))}>
            Remove {names.get(id) ?? "expansion"}
          </button>
        </div>
      ))}
      {open ? (
        <Picker
          label="Expansion"
          items={known}
          onPick={(item) => pick(item.id)}
          onAdd={(name) =>
            void add("game", { name, is_expansion: true }).then((id) => id && pick(id))
          }
        />
      ) : (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            Add an expansion
          </button>
        </div>
      )}
      <ErrorNote message={problem} />
    </fieldset>
  );
}
