// Games in progress, and starting another.
import { useState } from "react";

import { useLoad } from "../api/load";
import type { PlayReply, Records } from "../api/types";
import { newId } from "../lib/id";
import { emptyDraft, newSeat, seatName, type PlayDraft } from "../lib/playform";
import { count, dayWords } from "../lib/words";
import { ExpansionChoice, GameChoice, PersonChoice, PlaceChoice } from "../parts/Choose";
import { Confirm } from "../parts/Confirm";
import { ErrorNote } from "../parts/ErrorNote";
import { Heading } from "../parts/Heading";
import { discard, games, keep, type Game } from "../play/drafts";
import { Link, navigate, useRoute } from "../router";
import { useSession } from "../session";

/** A new game with the people and place of an earlier play, and for "again" the rest too. */
export function startFrom(from: PlayReply | undefined, again: boolean): PlayDraft {
  const draft = emptyDraft();
  if (!from) return draft;
  const { play } = from;
  const seats = play.players.flatMap((seat) =>
    seat.player_id === null || seat.name !== null
      ? []
      : [newSeat(seat.player_id, seatName(from, seat))],
  );
  return {
    ...draft,
    seats,
    place_id: play.place_id,
    ...(again
      ? { game_id: play.game_id, expansions: play.expansions.map((item) => item.game_id) }
      : {}),
  };
}

function NewPlay({
  first,
  records,
  reload,
}: {
  first: PlayDraft;
  records: Records;
  reload: () => void;
}) {
  const { user } = useSession();
  const [draft, setDraft] = useState(first);
  const [problem, setProblem] = useState("");
  const set = (more: Partial<PlayDraft>) => setDraft((now) => ({ ...now, ...more }));

  function start() {
    if (!records.games.some((game) => game.id === draft.game_id)) {
      return setProblem("Choose a game");
    }
    if (!draft.seats.length) return setProblem("Add at least one person");
    const made: Game = {
      id: newId(),
      draft,
      timer: { since: null, sum: 0 },
      hidden: false,
      started_at: Date.now(),
    };
    keep(user.id, made);
    navigate(`/play/${made.id}`);
  }

  return (
    <section className="block">
      <h2>A new game</h2>
      <GameChoice
        records={records}
        reload={reload}
        value={draft.game_id}
        onChoose={(game) => set({ game_id: game.id })}
      />
      <ExpansionChoice
        records={records}
        reload={reload}
        game={draft.game_id}
        value={draft.expansions}
        onChange={(expansions) => set({ expansions })}
      />
      <fieldset className="block">
        <legend>People</legend>
        {draft.seats.map((seat) => (
          <div key={seat.key} className="check-row">
            <b>{seat.name}</b>
            <button
              type="button"
              onClick={() => set({ seats: draft.seats.filter((other) => other.key !== seat.key) })}
            >
              Remove {seat.name}
            </button>
          </div>
        ))}
        <PersonChoice
          records={records}
          reload={reload}
          taken={draft.seats.map((seat) => seat.player_id)}
          onChoose={(id, name) =>
            setDraft((now) => ({ ...now, seats: [...now.seats, newSeat(id, name)] }))
          }
        />
      </fieldset>
      <PlaceChoice
        records={records}
        reload={reload}
        value={draft.place_id}
        onChoose={(place_id) => set({ place_id })}
      />
      <ErrorNote message={problem} />
      <div>
        <button type="button" className="primary" onClick={start}>
          Start scoring
        </button>
      </div>
    </section>
  );
}

function Starting({ again }: { again: string | null }) {
  const records = useLoad<Records>("/records");
  const latest = useLoad<{ items: { id: string }[] }>("/history?limit=1");
  const id = again ?? latest.data?.items[0]?.id;
  const from = useLoad<PlayReply>(id ? `/plays/${id}` : "/session");
  const waiting = !records.data || (!latest.data && !latest.error) || (id && !from.data);
  if (records.error) return <ErrorNote message={records.error.message} />;
  if (waiting && !from.error) return <p>Loading…</p>;
  return (
    <NewPlay
      first={startFrom(id ? from.data : undefined, again !== null)}
      records={records.data!}
      reload={records.reload}
    />
  );
}

export function Play() {
  const { user } = useSession();
  const { query } = useRoute();
  const records = useLoad<Records>("/records").data;
  const [held, setHeld] = useState(() => games(user.id));
  const [leaving, setLeaving] = useState<Game | null>(null);
  const nameOf = (game: Game) =>
    records?.games.find((item) => item.id === game.draft.game_id)?.name ?? "A game";

  return (
    <div className="page">
      <Heading>Play</Heading>
      <p>
        <Link to="/past">Record a past play</Link>
      </p>
      {held.length ? (
        <section className="block">
          <h2>Games in progress</h2>
          <ul className="list">
            {held.map((game) => (
              <li key={game.id} className="check-row">
                <b>{nameOf(game)}</b>
                <span className="muted">
                  {count(game.draft.seats.length, "person", "people")}, begun{" "}
                  {dayWords(game.draft.played_on)}
                </span>
                <Link to={`/play/${game.id}`}>Continue</Link>
                <button type="button" onClick={() => setLeaving(game)}>
                  Discard
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <Starting again={query.get("again")} />
      {leaving ? (
        <Confirm
          title="Discard this game?"
          message={`${nameOf(leaving)} and its scores are removed from this phone.`}
          action="Discard game"
          onConfirm={async () => {
            discard(user.id, leaving.id);
            setHeld(games(user.id));
          }}
          onClose={() => setLeaving(null)}
        />
      ) : null}
    </div>
  );
}
