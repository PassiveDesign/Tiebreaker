// What was recorded on this phone and is not on the server yet.
import { useCallback, useEffect, useState } from "react";

import { database } from "../local/copy";
import type { Queued } from "../local/db";
import { useLink } from "../local/link";
import { discard, queued, reopen, retry } from "../local/queue";
import { countQueue, run, useSync } from "../local/sync";
import { Confirm } from "../parts/Confirm";
import { Heading } from "../parts/Heading";
import { navigate } from "../router";
import { useSession } from "../session";

const KINDS: Record<Queued["type"], string> = {
  game: "Game",
  player: "Person",
  place: "Place",
  play: "Play",
};

const STATES: Record<Queued["state"], string> = {
  waiting: "waiting to upload",
  refused: "not accepted",
  sent: "uploaded",
};

export function Waiting() {
  const { user, users } = useSession();
  const { version } = useLink();
  const { busy } = useSync();
  const [entries, setEntries] = useState<Queued[]>();
  const [dropping, setDropping] = useState<Queued | null>(null);

  const load = useCallback(async () => {
    const db = await database();
    setEntries(db ? await queued(db) : []);
  }, []);
  useEffect(() => void load(), [load, version, busy]);

  const whose = (id: string) =>
    users.find((found) => found.id === id)?.display_name ?? "Somebody";

  async function again(entry: Queued) {
    await retry((await database())!, entry.id);
    await load();
    await run();
  }

  async function open(entry: Queued) {
    if (await reopen((await database())!, entry.id)) {
      await countQueue();
      navigate(`/past?game=${entry.id}`);
    }
  }

  return (
    <div className="page">
      <Heading>Waiting to upload</Heading>
      {entries && entries.length === 0 ? <p>Nothing is waiting.</p> : null}
      <ul className="list" aria-label="Waiting">
        {entries?.map((entry) => {
          const mine = entry.user_id === user.id;
          return (
            <li key={entry.id} className="check-row">
              <span className="row-text">
                <b>{entry.label}</b>
                <span className="muted">
                  {KINDS[entry.type]} · {whose(entry.user_id)} · {STATES[entry.state]}
                </span>
                {entry.problem ? (
                  <span>
                    {[
                      entry.problem.message,
                      ...entry.problem.errors.map((item) => `${item.field}: ${item.message}`),
                    ].join(". ")}
                  </span>
                ) : null}
                {mine ? null : (
                  <span className="muted">Waits for {whose(entry.user_id)} to sign in here</span>
                )}
              </span>
              {mine && entry.state === "refused" ? (
                <span className="together">
                  <button type="button" onClick={() => void again(entry)}>
                    Try again
                  </button>
                  {entry.type === "play" && entry.game ? (
                    <button type="button" onClick={() => void open(entry)}>
                      Open again
                    </button>
                  ) : null}
                  <button type="button" className="danger-quiet" onClick={() => setDropping(entry)}>
                    Discard
                  </button>
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
      {dropping ? (
        <Confirm
          title="Discard this?"
          message="It is only on this phone and cannot be brought back."
          action="Discard"
          onClose={() => setDropping(null)}
          onConfirm={async () => {
            await discard((await database())!, dropping.id);
            await countQueue();
            await load();
          }}
        />
      ) : null}
    </div>
  );
}
