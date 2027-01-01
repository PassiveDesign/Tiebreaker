// Games in progress, and starting another.
import { useEffect, useState } from "react";

import { useLoad } from "../api/load";
import type { GameRecord, PlayReply, Records } from "../api/types";
import { newId } from "../lib/id";
import { emptyDraft, forGame, newSeat, seatName, type PlayDraft } from "../lib/playform";
import { count, dayWords } from "../lib/words";
import { ExpansionChoice, GameChoice, PersonChoice, PlaceChoice } from "../parts/Choose";
import { Confirm } from "../parts/Confirm";
import { ErrorNote } from "../parts/ErrorNote";
import { Heading } from "../parts/Heading";
import { SheetChoice } from "../parts/SheetChoice";
import { discard, keep, useGames, type Game } from "../play/drafts";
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
      ? {
          game_id: play.game_id,
          expansions: play.expansions.map((item) => item.game_id),
          prefer_sheet: from.sheet?.sheet_id,
        }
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
  /** Records being added, which the game is not started without. */
  const [adding, setAdding] = useState(0);
  const onAdding = (on: boolean) => setAdding((now) => now + (on ? 1 : -1));
  const set = (more: Partial<PlayDraft>) => setDraft((now) => ({ ...now, ...more }));
  /** Until the game's sheets were read, which one to score on is not known. */
  const choosing = !!draft.game_id && draft.sheet === undefined;

  async function start() {
    const chosen = records.games.find((game) => game.id === draft.game_id);
    // A game just made may not be in the records yet; its name is then with the draft.
    if (!draft.game_id || (!chosen && !draft.game_name)) return setProblem("Choose a game");
    if (!draft.seats.length) return setProblem("Add at least one person");
    const made: Game = {
      id: newId(),
      draft: chosen ? { ...draft, game_name: chosen.name, rule: ruleOf(chosen) } : draft,
      timer: { since: null, sum: 0 },
      hidden: false,
      started_at: Date.now(),
    };
    await keep(user.id, made);
    navigate(`/play/${made.id}`);
  }

  return (
    <section className="block">
      <h2>A new game</h2>
      <GameChoice
        records={records}
        reload={reload}
        value={draft.game_id}
        onChoose={(game) =>
          setDraft((now) => ({
            ...forGame(now, game.id),
            game_name: game.name,
            rule: ruleOf(game),
          }))
        }
        onAdding={onAdding}
      />
      <SheetChoice
        game={draft.game_id}
        value={draft.sheet}
        prefer={draft.prefer_sheet}
        onChange={(sheet) => set({ sheet })}
      />
      <ExpansionChoice
        records={records}
        reload={reload}
        onAdding={onAdding}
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
          onAdding={onAdding}
          taken={draft.seats.map((seat) => seat.player_id)}
          onChoose={(id, name) =>
            setDraft((now) => ({ ...now, seats: [...now.seats, newSeat(id, name)] }))
          }
        />
      </fieldset>
      <PlaceChoice
        records={records}
        reload={reload}
        onAdding={onAdding}
        value={draft.place_id}
        onChoose={(place_id) => set({ place_id })}
      />
      <ErrorNote message={problem} />
      <div>
        <button
          type="button"
          className="primary"
          disabled={adding > 0 || choosing}
          onClick={() => void start()}
        >
          Start scoring
        </button>
      </div>
    </section>
  );
}

const ruleOf = (game: GameRecord) => ({
  cooperative: game.cooperative,
  highest_wins: game.highest_wins,
  no_points: game.no_points,
});

function Starting({ again }: { again: string | null }) {
  const records = useLoad<Records>("/records");
  const latest = useLoad<{ items: { id: string }[] }>("/history?limit=1");
  const id = again ?? latest.data?.items[0]?.id;
  const from = useLoad<PlayReply>(id ? `/plays/${id}` : "/overview");
  // The first answer fills the form, once: a later sync does not reset what was picked.
  const [first, setFirst] = useState<PlayDraft>();
  const known = latest.data || latest.error || again;
  const ready = !!known && (!id || !!from.data || !!from.error);
  useEffect(() => {
    if (!first && ready) setFirst(startFrom(id ? from.data : undefined, again !== null));
  }, [first, ready, id, from.data, again]);

  if (!records.data) {
    return records.error ? <ErrorNote message={records.error.message} /> : <p>Loading…</p>;
  }
  if (!first) return <p>Loading…</p>;
  return <NewPlay first={first} records={records.data} reload={records.reload} />;
}

export function Play() {
  const { user } = useSession();
  const { query } = useRoute();
  const records = useLoad<Records>("/records").data;
  const held = useGames(user.id);
  const [leaving, setLeaving] = useState<{ id: string; message: string } | null>(null);
  const nameOf = (game: Game) =>
    records?.games.find((item) => item.id === game.draft.game_id)?.name ??
    game.draft.game_name ??
    "A game";

  return (
    <div className="page">
      <Heading>Play</Heading>
      <p>
        <Link to="/past">Record a past play</Link>
      </p>
      {held && (held.games.length || held.unreadable.length) ? (
        <section className="block">
          <h2>Games in progress</h2>
          <ul className="list">
            {held.games.map((game) => (
              <li key={game.id} className="check-row">
                <b>{nameOf(game)}</b>
                <span className="muted">
                  {count(game.draft.seats.length, "person", "people")}, begun{" "}
                  {dayWords(game.draft.played_on)}
                </span>
                <Link to={game.past ? `/past?game=${game.id}` : `/play/${game.id}`}>Continue</Link>
                <button
                  type="button"
                  onClick={() =>
                    setLeaving({
                      id: game.id,
                      message: `${nameOf(game)} and its scores are removed from this phone.`,
                    })
                  }
                >
                  Discard
                </button>
              </li>
            ))}
            {held.unreadable.map((game) => (
              <li key={game.id} className="check-row">
                <b>A game this version cannot open</b>
                <button
                  type="button"
                  onClick={() =>
                    setLeaving({ id: game.id, message: "It is removed from this phone." })
                  }
                >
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
          message={leaving.message}
          action="Discard game"
          onConfirm={async () => {
            await discard(user.id, leaving.id);
          }}
          onClose={() => setLeaving(null)}
        />
      ) : null}
    </div>
  );
}
