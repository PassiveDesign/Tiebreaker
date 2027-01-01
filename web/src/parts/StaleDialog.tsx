// Someone else saved first: both values of each field, in words, and the choice.
import type { Names, PlayReply, Records } from "../api/types";
import type { Stale } from "../forms/useSave";
import { parse } from "../lib/scores";
import { dayWords } from "../lib/words";
import { Link } from "../router";
import { Dialog } from "./Dialog";

const LABELS: Record<string, string> = {
  game_id: "Game",
  place_id: "Place",
  played_on: "Day",
  duration_minutes: "Minutes",
  comments: "Notes",
  winner_note: "Why that winner",
  ignored: "Ignored",
  expansions: "Expansions",
  players: "People",
};

interface Person {
  player_id: string | null;
  score_text: string | null;
  winner: boolean;
  team: string | null;
  role: string | null;
  start_player: boolean;
  new_to_game: boolean;
}

export function words(field: string, value: unknown, names: Names): string {
  if (value === null || value === "") return "nothing";
  if (field === "game_id") return names.games[value as string] ?? "another game";
  if (field === "place_id") return names.places[value as string] ?? "another place";
  if (field === "played_on") return dayWords(value as string);
  if (field === "ignored") return value ? "yes" : "no";
  if (field === "expansions") {
    const ids = value as string[];
    return ids.map((id) => names.games[id] ?? "another game").join(", ") || "none";
  }
  if (field === "players") {
    return (value as Person[])
      .map((seat) => {
        const name = (seat.player_id && names.players[seat.player_id]) || "Someone";
        const total = parse(seat.score_text).total;
        return [
          name,
          total ?? seat.score_text,
          seat.winner ? "won" : "",
          seat.team ? `team ${seat.team}` : "",
          seat.role ?? "",
          seat.start_player ? "started" : "",
          seat.new_to_game ? "new to it" : "",
        ]
          .filter((part) => part !== null && part !== "")
          .join(" ");
      })
      .join("; ");
  }
  return String(value);
}

/** The names either side may mention. */
export function allNames(current: PlayReply, records: Records): Names {
  const of = (rows: { id: string; name: string }[]) =>
    Object.fromEntries(rows.map((row) => [row.id, row.name]));
  return {
    games: { ...of(records.games), ...current.names.games },
    players: { ...of(records.players), ...current.names.players },
    places: { ...of(records.places), ...current.names.places },
  };
}

export function StaleDialog({
  stale,
  records,
  onKeep,
  onClose,
}: {
  stale: Stale;
  records: Records;
  onKeep: () => void;
  onClose: () => void;
}) {
  const names = allNames(stale.current, records);
  return (
    <Dialog title="Someone else changed this first" onClose={onClose}>
      {stale.deleted ? (
        <>
          <p>
            It was deleted meanwhile. <Link to="/bin">Look in the bin</Link>
          </p>
          <div className="dialog-actions">
            <button type="button" onClick={onClose}>
              Close
            </button>
          </div>
        </>
      ) : (
        <>
          {stale.conflicts.map((conflict) => (
            <div key={conflict.field}>
              <h3>{LABELS[conflict.field] ?? conflict.field}</h3>
              <dl className="facts-list">
                <dt>Theirs</dt>
                <dd>{words(conflict.field, conflict.current, names)}</dd>
                <dt>Yours</dt>
                <dd>{words(conflict.field, conflict.yours, names)}</dd>
              </dl>
            </div>
          ))}
          <div className="dialog-actions actions">
            <button type="button" onClick={onKeep}>
              Keep theirs
            </button>
            <button type="button" className="primary" onClick={stale.useMine}>
              Use mine
            </button>
            <button type="button" onClick={onClose}>
              Close
            </button>
          </div>
        </>
      )}
    </Dialog>
  );
}
