// Games, players and places: rename them, and join two into one.
import { useState, type FormEvent } from "react";

import { api, messageOf } from "../api/client";
import { useLoad } from "../api/load";
import type { GameRecord, PlayerRecord, Records as Lists, RecordRow } from "../api/types";
import { Field } from "../forms/Field";
import { count } from "../lib/words";
import { Dialog } from "../parts/Dialog";
import { ErrorNote } from "../parts/ErrorNote";
import { Heading } from "../parts/Heading";
import { NeedsConnection, ServerButton } from "../parts/ServerButton";
import { Link } from "../router";
import { useSession } from "../session";

type Table = "games" | "players" | "places";

const SECTIONS: [Table, string][] = [
  ["games", "Games"],
  ["players", "Players"],
  ["places", "Places"],
];
const RULES = [
  ["cooperative", "Co-operative"],
  ["highest_wins", "Highest score wins"],
  ["no_points", "No points"],
] as const;

export interface Effect {
  plays: number;
  as_expansion: number;
  own_expansion: number;
  sheets: number;
  same_play: number;
  two_logins: boolean;
  can_join: boolean;
}

export function effectWords(effect: Effect, from: string, into: string): string[] {
  if (effect.same_play) {
    return [
      `${from} and ${into} are in ${count(effect.same_play, "play")} together, so they are two ` +
        "people and cannot be joined.",
    ];
  }
  if (effect.two_logins) return ["Each of them has a login, so they cannot be joined."];
  if (!effect.can_join) return ["A nameless player cannot be joined."];
  return [
    `${count(effect.plays, "play")} will name ${into} instead of ${from}.`,
    ...(effect.as_expansion ? [`${count(effect.as_expansion, "play")} used it as expansion.`] : []),
    ...(effect.own_expansion
      ? [`${count(effect.own_expansion, "play")} will drop it as an expansion of itself.`]
      : []),
    ...(effect.sheets ? [`${count(effect.sheets, "score sheet")} will move.`] : []),
  ];
}

function Rename({
  table,
  row,
  lists,
  onDone,
  onClose,
}: {
  table: Table;
  row: RecordRow;
  lists: Lists;
  onDone: () => void;
  onClose: () => void;
}) {
  const { users } = useSession();
  const game = row as GameRecord;
  const player = row as PlayerRecord;
  const [name, setName] = useState(row.name);
  const [rules, setRules] = useState({
    cooperative: game.cooperative,
    highest_wins: game.highest_wins,
    no_points: game.no_points,
  });
  const [login, setLogin] = useState(player.user_id ?? "");
  const [problem, setProblem] = useState("");
  const taken = new Set(lists.players.filter((p) => p.id !== row.id).map((p) => p.user_id));
  const rulesChanged = table === "games" && RULES.some(([key]) => rules[key] !== game[key]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setProblem("");
    const body = {
      version: row.version,
      name,
      ...(table === "games" ? rules : {}),
      ...(table === "players" && !player.is_anonymous ? { user_id: login || null } : {}),
    };
    try {
      await api.patch(`/${table}/${row.id}`, body);
      onDone();
      onClose();
    } catch (failure) {
      setProblem(messageOf(failure));
      onDone();
    }
  }

  return (
    <Dialog title={`Rename ${row.name}`} onClose={onClose}>
      <form onSubmit={(event) => void submit(event)} noValidate>
        <p>{count(row.plays, "play")} will show the new name.</p>
        <Field label="Name">
          {(props) => (
            <input
              {...props}
              value={name}
              maxLength={200}
              onChange={(e) => setName(e.target.value)}
            />
          )}
        </Field>
        {table === "games"
          ? RULES.map(([key, words]) => (
              <label key={key} className="check-row">
                <input
                  type="checkbox"
                  checked={rules[key]}
                  onChange={(e) => setRules({ ...rules, [key]: e.target.checked })}
                />
                {words}
              </label>
            ))
          : null}
        {rulesChanged ? <p>Past statistics of this game change with its rule.</p> : null}
        {table === "players" && !player.is_anonymous ? (
          <Field label="Login">
            {(props) => (
              <select {...props} value={login} onChange={(e) => setLogin(e.target.value)}>
                <option value="">None: a guest</option>
                {users
                  .filter((user) => !taken.has(user.id))
                  .map((user) => (
                    <option key={user.id} value={user.id}>
                      {user.display_name}
                    </option>
                  ))}
              </select>
            )}
          </Field>
        ) : null}
        <ErrorNote message={problem} />
        <div className="dialog-actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary">
            Save
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function Join({
  table,
  row,
  lists,
  onDone,
  onClose,
}: {
  table: Table;
  row: RecordRow;
  lists: Lists;
  onDone: () => void;
  onClose: () => void;
}) {
  const [into, setInto] = useState("");
  const [effect, setEffect] = useState<Effect | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const others: RecordRow[] = lists[table].filter((other) => other.id !== row.id);
  const target = others.find((other) => other.id === into);

  async function choose(id: string) {
    setInto(id);
    setEffect(null);
    setProblem("");
    if (!id) return;
    try {
      setEffect(await api.get<Effect>(`/${table}/${row.id}/join?into=${id}`));
    } catch (failure) {
      setProblem(messageOf(failure));
    }
  }

  async function join() {
    setBusy(true);
    setProblem("");
    try {
      await api.post(`/${table}/${row.id}/join`, {
        into,
        version: row.version,
        into_version: target!.version,
      });
      onDone();
      onClose();
    } catch (failure) {
      setProblem(messageOf(failure));
      setBusy(false);
      onDone();
    }
  }

  return (
    <Dialog title={`Join ${row.name}`} onClose={onClose}>
      <Field label="Join with" hint="The one chosen keeps its name.">
        {(props) => (
          <select {...props} value={into} onChange={(e) => void choose(e.target.value)}>
            <option value="">Choose</option>
            {others.map((other) => (
              <option key={other.id} value={other.id}>
                {other.name} ({count(other.plays, "play")})
              </option>
            ))}
          </select>
        )}
      </Field>
      {effect && target ? (
        <>
          {effectWords(effect, row.name, target.name).map((words) => (
            <p key={words}>{words}</p>
          ))}
          {effect.can_join ? <p>This cannot be undone.</p> : null}
        </>
      ) : null}
      <ErrorNote message={problem} />
      <div className="dialog-actions">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="danger"
          disabled={busy || !effect?.can_join}
          onClick={() => void join()}
        >
          Join them
        </button>
      </div>
    </Dialog>
  );
}

export function Records() {
  const { data, error, reload } = useLoad<Lists>("/records");
  const [open, setOpen] = useState<{ what: "rename" | "join"; table: Table; id: string }>();
  const row = open && data?.[open.table].find((item: RecordRow) => item.id === open.id);
  const Open = open?.what === "join" ? Join : Rename;

  return (
    <div className="page">
      <Heading>Games, players and places</Heading>
      <ErrorNote message={error?.message} />
      <NeedsConnection />
      {SECTIONS.map(([table, words]) => (
        <section key={table} className="block">
          <h2>{words}</h2>
          <ul className="list" aria-label={words}>
            {data?.[table].map((item: RecordRow) => (
              <li key={item.id} className="check-row">
                <b>{item.name}</b>
                <span className="muted">{count(item.plays, "play")}</span>
                <span className="together">
                  <ServerButton onClick={() => setOpen({ what: "rename", table, id: item.id })}>
                    Rename<span className="visually-hidden"> {item.name}</span>
                  </ServerButton>
                  <ServerButton onClick={() => setOpen({ what: "join", table, id: item.id })}>
                    Join<span className="visually-hidden"> {item.name}</span>
                  </ServerButton>
                  {table === "games" ? (
                    <Link to={`/games/${item.id}/sheets`}>
                      Sheets<span className="visually-hidden"> of {item.name}</span>
                    </Link>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {open && row && data ? (
        <Open
          key={`${open.what} ${row.id}`}
          table={open.table}
          row={row}
          lists={data}
          onDone={reload}
          onClose={() => setOpen(undefined)}
        />
      ) : null}
    </div>
  );
}
