// Scoring a game at the table: totals, who leads, a timer, and finishing.
import { useEffect, useState, type FormEvent } from "react";

import { ApiError, messageOf } from "../api/client";
import { useLoad } from "../api/load";
import type { GameRecord, Records } from "../api/types";
import { Field } from "../forms/Field";
import {
  everybody,
  missing,
  newBody,
  suggested,
  tick,
  ticked,
  type PlayDraft,
  type SeatDraft,
} from "../lib/playform";
import { parse } from "../lib/scores";
import { dayWords } from "../lib/words";
import { save as saveEntry } from "../local/add";
import { database } from "../local/copy";
import { reopen } from "../local/queue";
import { EmptyPage } from "../parts/EmptyPage";
import { ErrorNote } from "../parts/ErrorNote";
import { Heading } from "../parts/Heading";
import {
  discard,
  elapsed,
  keep,
  minutes,
  settled,
  useGame,
  type Game,
} from "../play/drafts";
import { Link, navigate } from "../router";
import { useSession } from "../session";

const KEYS = ["7", "8", "9", "+", "4", "5", "6", "−", "1", "2", "3", ".", "0"];

/** The screen stays on while scoring, where the browser allows it. */
function useAwake() {
  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null;
    let gone = false;
    const ask = () => {
      if (document.visibilityState !== "visible") return;
      navigator.wakeLock?.request("screen").then(
        (found) => {
          if (gone) void found.release();
          else lock = found;
        },
        () => {},
      );
    };
    ask();
    document.addEventListener("visibilitychange", ask);
    return () => {
      gone = true;
      document.removeEventListener("visibilitychange", ask);
      void lock?.release().catch(() => {});
    };
  }, []);
}

function Clock({ game, change }: { game: Game; change: (next: Game) => void }) {
  const [now, setNow] = useState(Date.now);
  const running = game.timer.since !== null;
  useEffect(() => {
    setNow(Date.now());
    if (!running) return;
    const beat = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(beat);
  }, [running, game.timer]);
  const seconds = Math.floor(elapsed(game.timer, now) / 1000);
  const shown = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  return (
    <div className="check-row">
      <span>
        Time <b role="timer">{shown}</b>
      </span>
      <button
        type="button"
        onClick={() => {
          const at = Date.now();
          const timer = running
            ? { since: null, sum: elapsed(game.timer, at) }
            : { since: at, sum: game.timer.sum };
          change({ ...game, timer });
        }}
      >
        {running ? "Pause" : "Start the timer"}
      </button>
      <label>
        Set minutes{" "}
        <input
          type="number"
          min="0"
          inputMode="numeric"
          style={{ width: "6rem" }}
          value={minutes(game.timer, now)}
          onChange={(event) => {
            const typed = Math.max(0, Math.floor(Number(event.target.value) || 0));
            const since = running ? Date.now() : null;
            change({ ...game, timer: { since, sum: typed * 60_000 } });
          }}
        />
      </label>
    </div>
  );
}

function Scoring({ first, records }: { first: Game; records: Records }) {
  const { user } = useSession();
  const [game, setGame] = useState(first);
  const [stored, setStored] = useState(true);
  const [current, setCurrent] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  useAwake();
  // Another tab may have gone on with this game.
  useEffect(() => setGame(first), [first]);

  const { draft } = game;
  const rules: GameRecord | undefined = records.games.find((item) => item.id === draft.game_id);
  const rule = rules ?? draft.rule ?? {};
  const winners = ticked(draft, rule);
  const leading = suggested(draft, rule);

  // Saved on every change.
  const change = (next: Game) => {
    setGame(next);
    void keep(user.id, next).then(setStored);
  };
  const edit = (next: PlayDraft) => change({ ...game, draft: next });
  const seatChange = (key: string, more: Partial<SeatDraft>) =>
    edit({
      ...draft,
      seats: draft.seats.map((seat) => (seat.key === key ? { ...seat, ...more } : seat)),
    });

  function press(seat: SeatDraft, key: string) {
    const typed = key === "−" ? "-" : key;
    seatChange(seat.key, { score: seat.score + typed });
  }
  function next(seat: SeatDraft) {
    const at = draft.seats.findIndex((other) => other.key === seat.key);
    setCurrent(draft.seats[(at + 1) % draft.seats.length]!.key);
  }

  function finish() {
    setFinishing(true);
    setCurrent(null);
    const run = minutes(game.timer, Date.now());
    if (!game.typed_minutes) edit({ ...draft, duration: run > 0 ? String(run) : "" });
  }

  async function save(event?: FormEvent) {
    event?.preventDefault();
    const short = missing(draft, rule, true);
    setProblem(short);
    if (short) return;
    setBusy(true);
    const entered = Date.now();
    const done = { ...game, finished_at: entered };
    change(done);
    await settled();
    const name = rules?.name ?? draft.game_name ?? "A game";
    try {
      await saveEntry(
        {
          id: game.id,
          type: "play",
          user_id: user.id,
          label: `${name} · ${dayWords(draft.played_on)}`,
          data: newBody(game.id, draft, rule, { entered, started: game.started_at }),
          game: done,
        },
        game.id,
      );
    } catch (error) {
      // A refused play comes back from the queue to the games, to be repaired.
      const db = await database();
      if (db) await reopen(db, game.id);
      setBusy(false);
      const fields =
        error instanceof ApiError
          ? error.errors.map((item) => `${item.field}: ${item.message}`).join(". ")
          : "";
      return setProblem(fields || messageOf(error));
    }
    await discard(user.id, game.id);
    navigate(`/plays/${game.id}`, { replace: true });
  }

  const box = (label: string, checked: boolean, set: (checked: boolean) => void) => (
    <label className="check-row">
      <input type="checkbox" checked={checked} onChange={(e) => set(e.target.checked)} />
      {label}
    </label>
  );
  const line = (label: string, value: string, set: (value: string) => void) => (
    <Field label={label}>
      {(props) => <input {...props} value={value} onChange={(e) => set(e.target.value)} />}
    </Field>
  );

  return (
    <>
      {stored ? null : (
        <p className="form-error" role="alert">
          This phone will not store the game. Closing the app loses it.
        </p>
      )}
      <Clock game={game} change={change} />
      {box("Hide totals", game.hidden, (hidden) => change({ ...game, hidden }))}
      {game.hidden || !leading?.length ? null : (
        <p role="status">Leading: {leading.map((at) => draft.seats[at]!.name).join(", ")}</p>
      )}
      {draft.seats.map((seat) => {
        const total = parse(seat.score).total;
        const open = current === seat.key;
        return (
          <div
            key={seat.key}
            className={open ? "seat chosen" : "seat"}
            role="group"
            aria-label={seat.name}
          >
            <div className="seat-head">
              <button type="button" aria-expanded={open} onClick={() => setCurrent(seat.key)}>
                {seat.name}
              </button>
              {game.hidden ? null : (
                <output className="total" aria-label={`Total of ${seat.name}`}>
                  {total ?? "–"}
                </output>
              )}
            </div>
            <input
              className="score"
              aria-label={`Score of ${seat.name}`}
              inputMode="none"
              autoComplete="off"
              maxLength={500}
              value={seat.score}
              onFocus={() => setCurrent(seat.key)}
              onChange={(e) => seatChange(seat.key, { score: e.target.value })}
            />
            {open ? (
              <div className="pad" role="group" aria-label={`Keys for ${seat.name}`}>
                {KEYS.map((key) => (
                  <button key={key} type="button" onClick={() => press(seat, key)}>
                    {key}
                  </button>
                ))}
                <button
                  type="button"
                  aria-label="Delete the last character"
                  onClick={() => seatChange(seat.key, { score: seat.score.slice(0, -1) })}
                >
                  ⌫
                </button>
                <button type="button" onClick={() => seatChange(seat.key, { score: "" })}>
                  C
                </button>
                <button type="button" className="wide" onClick={() => next(seat)}>
                  Next person
                </button>
              </div>
            ) : null}
            <details>
              <summary>More about {seat.name}</summary>
              {box("Started", seat.start_player, (start_player) =>
                seatChange(seat.key, { start_player }),
              )}
              {box("New to the game", seat.new_to_game, (new_to_game) =>
                seatChange(seat.key, { new_to_game }),
              )}
              <div className="pair">
                {line(`Team of ${seat.name}`, seat.team, (team) => seatChange(seat.key, { team }))}
                {line(`Role of ${seat.name}`, seat.role, (role) => seatChange(seat.key, { role }))}
              </div>
            </details>
          </div>
        );
      })}
      {finishing ? (
        <form className="block" onSubmit={(event) => void save(event)} noValidate>
          <h2>Finish</h2>
          {rules?.cooperative ? (
            <fieldset className="block">
              <legend>Result</legend>
              {[true, false].map((won) => (
                <label key={String(won)} className="check-row">
                  <input
                    type="radio"
                    name="together"
                    checked={draft.chosen && draft.together === won}
                    onChange={() => edit(everybody(draft, won))}
                  />
                  {won ? "Everybody won" : "Everybody lost"}
                </label>
              ))}
            </fieldset>
          ) : (
            <fieldset className="block">
              <legend>Winners</legend>
              {draft.seats.map((seat, at) => (
                <div key={seat.key}>
                  {box(`${seat.name} won`, winners[at]!, (won) => edit(tick(draft, rule, at, won)))}
                </div>
              ))}
            </fieldset>
          )}
          {!rules?.cooperative && draft.chosen && String(leading ?? []) !== String(at(winners))
            ? line("Why? (optional)", draft.winner_note, (winner_note) =>
                edit({ ...draft, winner_note }),
              )
            : null}
          {line("Minutes taken", draft.duration, (duration) =>
            // Emptied, it follows the timer again.
            change({ ...game, typed_minutes: duration !== "", draft: { ...draft, duration } }),
          )}
          {line("Notes", draft.comments, (comments) => edit({ ...draft, comments }))}
          <ErrorNote message={problem} />
          <div className="actions">
            <button type="submit" className="primary" disabled={busy}>
              {problem && !busy ? "Try again" : "Save the play"}
            </button>
            <button type="button" onClick={() => setFinishing(false)}>
              Back to the scores
            </button>
          </div>
        </form>
      ) : (
        <div className="actions">
          <button type="button" className="primary" onClick={finish}>
            Finish
          </button>
          <Link to="/play">Leave for now</Link>
        </div>
      )}
    </>
  );
}

/** The positions that are ticked. */
function at(winners: boolean[]): number[] {
  return winners.flatMap((won, position) => (won ? [position] : []));
}

export function Score({ id }: { id: string }) {
  const { user } = useSession();
  const records = useLoad<Records>("/records");
  const found = useGame(user.id, id);
  if (found === undefined) return <p className="page">Loading…</p>;
  if (!found) {
    return (
      <EmptyPage title="No such game">
        <p>It is not on this phone. A finished game is in the history.</p>
        <Link to="/play">Go to Play</Link>
      </EmptyPage>
    );
  }
  const name = records.data?.games.find((game) => game.id === found.draft.game_id)?.name;
  return (
    <div className="page">
      <Heading>{name ?? found.draft.game_name ?? "Scoring"}</Heading>
      <ErrorNote message={records.error?.message} />
      {records.data ? <Scoring first={found} records={records.data} /> : <p>Loading…</p>}
    </div>
  );
}
