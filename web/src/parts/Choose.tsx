// Choosing games, people, places and expansions, and adding one on the spot.
import { useState } from "react";

import { api, messageOf } from "../api/client";
import type { GameRecord, PlayerRecord, Records, RecordRow } from "../api/types";
import { useSession } from "../session";
import { ErrorNote } from "./ErrorNote";
import { NewGame, Picker } from "./Picker";

/** Add a record, and say what went wrong when that fails. */
function useAdd(reload: () => void) {
  const [problem, setProblem] = useState("");
  async function add<T>(path: string, body: object): Promise<T | undefined> {
    setProblem("");
    try {
      const made = await api.post<T>(path, body);
      reload();
      return made;
    } catch (error) {
      setProblem(messageOf(error));
      return undefined;
    }
  }
  return { add, problem };
}

interface Common {
  records: Records;
  reload: () => void;
}

export function GameChoice({
  records,
  reload,
  value,
  onChoose,
}: Common & { value: string | null; onChoose: (game: GameRecord) => void }) {
  const { add, problem } = useAdd(reload);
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
            void add<GameRecord>("/games", { name: naming, ...rules }).then(
              (made) => made && pick(made),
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
  records,
  reload,
  taken,
  onChoose,
  label = "Add a person",
}: Common & {
  taken: readonly (string | null)[];
  onChoose: (id: string, name: string) => void;
  label?: string;
}) {
  const { users } = useSession();
  const { add, problem } = useAdd(reload);
  const tied = new Set(records.players.map((player) => player.user_id));
  const logins = users
    .filter((user) => !tied.has(user.id))
    .map((user) => ({ id: `user:${user.id}`, name: user.display_name }));
  const people = records.players.filter(
    (player) => !player.is_anonymous && !taken.includes(player.id),
  );

  const make = (body: object) =>
    void add<PlayerRecord>("/players", body).then((made) => made && onChoose(made.id, made.name));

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
  records,
  reload,
  value,
  onChoose,
}: Common & { value: string | null; onChoose: (id: string | null) => void }) {
  const { add, problem } = useAdd(reload);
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
          void add<RecordRow>("/places", { name }).then((made) => made && pick(made.id))
        }
      />
      <ErrorNote message={problem} />
    </>
  );
}

export function ExpansionChoice({
  records,
  reload,
  game,
  value,
  onChange,
}: Common & { game: string | null; value: string[]; onChange: (ids: string[]) => void }) {
  const { add, problem } = useAdd(reload);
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
            void add<GameRecord>("/games", { name, is_expansion: true }).then(
              (made) => made && pick(made.id),
            )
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
