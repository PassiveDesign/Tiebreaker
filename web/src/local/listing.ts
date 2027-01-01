// The history as listing.py gives it: filtered, searched, counted and cut into pages.
import type { HistoryItem, Names, Play } from "../api/types";
import { fold } from "../lib/words";
import { compare, type Snapshot } from "./snapshot";

const MAX_WORDS = 8;
const NOBODY = "Someone";

export interface Filters {
  q?: string;
  game_id?: string | null;
  player_id?: string | null;
  place_id?: string | null;
  year?: string | null;
  expansion_id?: string | null;
}

const holds = (text: string | null | undefined, word: string) => !!text && fold(text).includes(word);

/** Whether a word of the search is in any name or note of the play. */
function says(found: Snapshot, play: Play, word: string): boolean {
  const game = (id: string) => holds(found.games.get(id)?.name, word);
  return (
    game(play.game_id) ||
    (play.place_id !== null && holds(found.places.get(play.place_id)?.name, word)) ||
    play.players.some(
      (seat) =>
        (seat.player_id !== null && holds(found.players.get(seat.player_id)?.name, word)) ||
        holds(seat.name, word),
    ) ||
    play.expansions.some((used) => game(used.game_id)) ||
    holds(play.comments, word) ||
    holds(play.winner_note, word)
  );
}

function matching(found: Snapshot, filters: Filters): Play[] {
  const words = (filters.q ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, MAX_WORDS)
    .map(fold);
  return found.plays.filter(
    (play) =>
      (!filters.game_id || play.game_id === filters.game_id) &&
      (!filters.place_id || play.place_id === filters.place_id) &&
      (!filters.year || play.played_on.slice(0, 4) === filters.year) &&
      (!filters.player_id || play.players.some((seat) => seat.player_id === filters.player_id)) &&
      (!filters.expansion_id ||
        play.expansions.some((used) => used.game_id === filters.expansion_id)) &&
      words.every((word) => says(found, play, word)),
  );
}

function item(found: Snapshot, play: Play): HistoryItem {
  const game = found.games.get(play.game_id);
  return {
    id: play.id,
    version: play.version,
    played_on: play.played_on,
    game_id: play.game_id,
    game: game?.name ?? "",
    place: (play.place_id === null ? undefined : found.places.get(play.place_id)?.name) ?? null,
    ignored: play.ignored,
    online: !!(play as { online?: boolean }).online,
    cooperative: !!game?.cooperative,
    player_count: play.players.length,
    expansions: play.expansions
      .flatMap((used) => found.games.get(used.game_id)?.name ?? [])
      .sort(compare),
    has_notes: !!(play.comments || play.winner_note),
    players: play.players.map((seat) => {
      const who = seat.player_id === null ? undefined : found.players.get(seat.player_id);
      return {
        name: who && !who.is_anonymous ? who.name : (seat.name ?? NOBODY),
        score_text: seat.score_text,
        winner: seat.winner,
      };
    }),
    ...(play.waiting ? { waiting: true } : {}),
  };
}

export function history(found: Snapshot, filters: Filters, offset: number, limit: number) {
  const plays = matching(found, filters);
  return {
    items: plays.slice(offset, offset + limit).map((play) => item(found, play)),
    total: plays.length,
  };
}

/** The name of each game, player and place a play mentions. */
export function namesOf(found: Snapshot, play: Play): Names {
  const named = (records: Map<string, { name: string }>, ids: (string | null)[]) =>
    Object.fromEntries(
      ids.flatMap((id) => {
        const record = id === null ? undefined : records.get(id);
        return record ? [[id!, record.name]] : [];
      }),
    );
  return {
    games: named(found.games, [play.game_id, ...play.expansions.map((used) => used.game_id)]),
    players: named(
      found.players,
      play.players.map((seat) => seat.player_id),
    ),
    places: named(found.places, [play.place_id]),
  };
}
