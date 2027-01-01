// Bring in a BG Stats export: a preview that changes nothing, then the person's choice.
import { useState, type ReactNode } from "react";

import { api, ApiError, messageOf } from "../api/client";
import { useLoad } from "../api/load";
import type { Imported, Kind, Preview, PreviewPlay, Records } from "../api/types";
import { Field } from "../forms/Field";
import { count, dayWords } from "../lib/words";
import { ErrorNote } from "../parts/ErrorNote";
import { Heading } from "../parts/Heading";
import { NeedsConnection, ServerButton } from "../parts/ServerButton";
import { Table } from "../parts/Figures";
import { Link } from "../router";
import { useSession } from "../session";

const KINDS: [Kind, string][] = [
  ["play", "Plays"],
  ["game", "Games"],
  ["player", "Players"],
  ["place", "Places"],
];
const STATES = [
  ["new", "New"],
  ["same", "Already here"],
  ["changed", "Changed"],
  ["deleted_here", "Deleted here"],
  ["unusable", "Unusable"],
] as const;
const ODD: Record<string, string> = {
  bad_sheet: "its score sheet cannot be read",
  bad_value: "a value that cannot be read",
  unmatched_cells: "sheet cells that match nobody",
  sheet_differs: "the sheet adds up to another total",
  own_expansion: "lists itself as an expansion",
  unknown_place: "an unknown place",
  unknown_expansion: "an unknown expansion",
  repeated_expansion: "an expansion listed twice",
  no_date: "no date",
  no_game: "an unknown game",
  no_uuid: "no identifier",
};

/** Who the file's players can be paired with, before the person chooses. */
export function preselected(
  preview: Preview,
  me: string,
  untied: readonly string[],
): Record<string, string> {
  const exporter = preview.players.find((player) => player.is_exporter && !player.is_anonymous);
  return exporter && exporter.user_id === null && untied.includes(me)
    ? { [me]: exporter.uuid }
    : {};
}

function Listed({ title, rows }: { title: string; rows: ReactNode[] }) {
  if (!rows.length) return null;
  return (
    <details className="block">
      <summary>
        {title} ({rows.length})
      </summary>
      <ul className="list">
        {rows.map((row, at) => (
          <li key={at} className="check-row">
            {row}
          </li>
        ))}
      </ul>
    </details>
  );
}

const playWords = (play: PreviewPlay) => `${play.game}, ${dayWords(play.played_on)}`;

export function PreviewView({
  preview,
  records,
  busy,
  onImport,
}: {
  preview: Preview;
  records: Records;
  busy: boolean;
  onImport: (logins: Record<string, string>, changes: { kind: Kind; uuid: string }[]) => void;
}) {
  const { user, users } = useSession();
  // A login tied to a player, in the file or only here, is only shown.
  const tiedHere = new Set(records.players.map((player) => player.user_id));
  const tiedInFile = new Map(preview.players.map((player) => [player.user_id, player.name]));
  const untied = users.filter((one) => !tiedHere.has(one.id) && !tiedInFile.has(one.id));
  const [logins, setLogins] = useState(() =>
    preselected(
      preview,
      user.id,
      untied.map((one) => one.id),
    ),
  );
  const [ticks, setTicks] = useState<Set<string>>(new Set());
  const free = preview.players.filter((player) => !player.is_anonymous && player.user_id === null);
  const nameHere = (id: string) =>
    tiedInFile.get(id) ?? records.players.find((player) => player.user_id === id)?.name;

  return (
    <>
      <h2>Nothing has been changed yet</h2>
      <Table label="What the file holds" head={["Kind", ...STATES.map(([, words]) => words)]}>
        {KINDS.map(([kind, words]) => (
          <tr key={kind}>
            <th scope="row">{words}</th>
            {STATES.map(([state]) => (
              <td key={state}>{preview.counts[kind][state]}</td>
            ))}
          </tr>
        ))}
      </Table>
      {preview.changed.length ? (
        <details className="block">
          <summary>Changes offered ({preview.changed.length})</summary>
          {preview.changed.map((change) => {
            const key = `${change.kind} ${change.uuid}`;
            return (
              <div key={key} className="seat">
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={ticks.has(key)}
                    onChange={(event) => {
                      const next = new Set(ticks);
                      if (event.target.checked) next.add(key);
                      else next.delete(key);
                      setTicks(next);
                    }}
                  />
                  Change {change.label}
                </label>
                {change.edited_here ? <p>Edited here since the last import.</p> : null}
                <dl className="facts-list">
                  {change.shown.map((item) => (
                    <div key={item.field} style={{ display: "contents" }}>
                      <dt>{item.field}</dt>
                      <dd>
                        {item.old} → {item.new}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            );
          })}
        </details>
      ) : null}
      <Listed
        title="Likely duplicates"
        rows={preview.likely_duplicates.map((pair) => `${pair.game}, ${dayWords(pair.played_on)}`)}
      />
      <Listed
        title="Over 24 hours"
        rows={preview.long_durations.map(
          (play) => `${playWords(play)}: ${play.duration_minutes} minutes`,
        )}
      />
      <Listed
        title="Unknown players"
        rows={preview.unknown_players.map(
          (play) => `${playWords(play)}: ${count(play.seats!, "seat")}`,
        )}
      />
      <Listed
        title="No winner"
        rows={preview.without_winner.map(
          (play) => `${playWords(play)}${play.cooperative ? " (co-operative)" : ""}`,
        )}
      />
      <Listed title="Ignored" rows={preview.ignored.map(playWords)} />
      <Listed
        title="Odd"
        rows={preview.odd.map(
          (odd) =>
            `${odd.label}: ${ODD[odd.code] ?? odd.code}${odd.detail ? ` (${odd.detail})` : ""}`,
        )}
      />
      <Listed
        title="Left out"
        rows={Object.entries(preview.left_out)
          .filter(([, number]) => number)
          .map(([what, number]) => `${what}: ${number}`)}
      />
      <Listed
        title="Deleted in BG Stats, and kept here"
        rows={Object.entries(preview.deleted_objects).map(
          ([what, found]) => `${what}: ${found.total}, of which ${found.here} are here`,
        )}
      />
      <fieldset className="block">
        <legend>Who is who</legend>
        {users.map((person) =>
          untied.includes(person) ? (
            <Field key={person.id} label={`${person.display_name} is`}>
              {(props) => (
                <select
                  {...props}
                  value={logins[person.id] ?? ""}
                  onChange={(event) => {
                    const next = { ...logins };
                    if (event.target.value) next[person.id] = event.target.value;
                    else delete next[person.id];
                    setLogins(next);
                  }}
                >
                  <option value="">Nobody in this file</option>
                  {free.map((player) => (
                    <option key={player.uuid} value={player.uuid}>
                      {player.name} ({count(player.plays, "play")})
                    </option>
                  ))}
                </select>
              )}
            </Field>
          ) : (
            <p key={person.id}>
              {person.display_name} is {nameHere(person.id)}.
            </p>
          ),
        )}
      </fieldset>
      <div>
        <ServerButton
          className="primary"
          disabled={busy}
          onClick={() =>
            onImport(
              logins,
              preview.changed
                .filter((change) => ticks.has(`${change.kind} ${change.uuid}`))
                .map(({ kind, uuid }) => ({ kind, uuid })),
            )
          }
        >
          Import
        </ServerButton>
      </div>
    </>
  );
}

export function Import() {
  const records = useLoad<Records>("/records");
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [turn, setTurn] = useState(0);
  const [done, setDone] = useState<Imported | null>(null);
  const [problem, setProblem] = useState("");
  const [again, setAgain] = useState(false);
  const [busy, setBusy] = useState(false);

  async function look(file: string) {
    setBusy(true);
    setProblem("");
    setAgain(false);
    setDone(null);
    setPreview(null);
    try {
      setPreview(await api.post<Preview>("/imports/preview", { text: file }));
      setTurn((now) => now + 1);
      records.reload();
    } catch (failure) {
      setProblem(messageOf(failure));
    }
    setBusy(false);
  }

  async function bringIn(
    logins: Record<string, string>,
    changes: { kind: Kind; uuid: string }[],
  ) {
    setBusy(true);
    setProblem("");
    try {
      const body = { text, digest: preview!.digest, logins, changes };
      setDone(await api.post<Imported>("/imports", body));
      setPreview(null);
    } catch (failure) {
      setAgain(failure instanceof ApiError && failure.code === "preview_changed");
      setProblem(messageOf(failure));
    }
    setBusy(false);
  }

  return (
    <div className="page">
      <Heading>Import from BG Stats</Heading>
      <Field label="The export file (.json)">
        {(props) => (
          <input
            {...props}
            type="file"
            accept=".json,application/json"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              void file.text().then((read) => {
                setText(read);
                void look(read);
              });
            }}
          />
        )}
      </Field>
      {busy ? <p role="status">Working…</p> : null}
      <NeedsConnection />
      <ErrorNote message={problem} />
      {again ? (
        <div>
          <ServerButton onClick={() => void look(text)}>Look again</ServerButton>
        </div>
      ) : null}
      {preview && records.data ? (
        <PreviewView
          key={turn}
          preview={preview}
          records={records.data}
          busy={busy}
          onImport={(logins, changes) => void bringIn(logins, changes)}
        />
      ) : null}
      {done ? (
        <section className="block">
          <h2>{done.import_id ? "Imported" : "There was nothing new"}</h2>
          <ul>
            {KINDS.map(([kind, words]) => (
              <li key={kind}>
                {words}: {done.added[kind]} added, {done.changed[kind]} changed
              </li>
            ))}
          </ul>
          <p>
            <Link to="/history">See the history</Link>
          </p>
        </section>
      ) : null}
    </div>
  );
}
