// A whole play as a form holds it, and the bodies made from it.
import type { Layout, Play, PlayReply } from "../api/types";
import { newId } from "./id";
import { parse } from "./scores";
import { today } from "./words";
import { suggestWinners, type Rule } from "./winners";

export interface SeatDraft {
  key: string;
  seat_id: string | null;
  player_id: string | null;
  name: string;
  score: string;
  winner: boolean;
  team: string;
  role: string;
  start_player: boolean;
  new_to_game: boolean;
  cells?: Record<string, string>;
}

/** The sheet a play is scored on, copied into it at the start. */
export interface DraftSheet {
  sheet_id: string;
  version_id: string;
  name: string;
  layout: Layout;
}

export interface PlayDraft {
  game_id: string | null;
  place_id: string | null;
  played_on: string;
  duration: string;
  comments: string;
  winner_note: string;
  ignored: boolean;
  expansions: string[];
  seats: SeatDraft[];
  /** For a co-operative game of a new play; null until said. */
  together: boolean | null;
  /** Whether the person has chosen the winners of a new play. */
  chosen: boolean;
  sheet?: DraftSheet | null;
  repeats?: Record<string, number>;
  /** The game's name and rules as they were at the start, for when its record is gone. */
  game_name?: string;
  rule?: Rule;
}

export function newSeat(player_id: string | null, name: string): SeatDraft {
  return {
    key: newId(),
    seat_id: null,
    player_id,
    name,
    score: "",
    winner: false,
    team: "",
    role: "",
    start_player: false,
    new_to_game: false,
  };
}

export function emptyDraft(): PlayDraft {
  return {
    game_id: null,
    place_id: null,
    played_on: today(),
    duration: "",
    comments: "",
    winner_note: "",
    ignored: false,
    expansions: [],
    seats: [],
    together: null,
    chosen: false,
  };
}

export function seatName(reply: PlayReply, seat: Play["players"][number]): string {
  const known = seat.player_id === null ? undefined : reply.names.players[seat.player_id];
  return seat.name ?? known ?? "Someone";
}

export function draftOf(reply: PlayReply): PlayDraft {
  const { play } = reply;
  return {
    game_id: play.game_id,
    place_id: play.place_id,
    played_on: play.played_on,
    duration: play.duration_minutes === null ? "" : String(play.duration_minutes),
    comments: play.comments ?? "",
    winner_note: play.winner_note ?? "",
    ignored: play.ignored,
    expansions: play.expansions.map((item) => item.game_id),
    seats: play.players.map((seat) => ({
      key: seat.id,
      seat_id: seat.id,
      player_id: seat.player_id,
      name: seatName(reply, seat),
      score: seat.score_text ?? "",
      winner: seat.winner,
      team: seat.team ?? "",
      role: seat.role ?? "",
      start_player: seat.start_player,
      new_to_game: seat.new_to_game,
    })),
    together: play.players.some((seat) => seat.winner),
    chosen: true,
  };
}

/** The seats the scores say have won. */
export function suggested(draft: PlayDraft, game: Rule): number[] | null {
  const seats = draft.seats.map((seat) => ({
    total: parse(seat.score).total,
    team: seat.team.trim() || null,
  }));
  return suggestWinners(game, seats);
}

/**
 * A co-operative game: each seat follows the one result shown. The marks already recorded stay
 * as they are while they still say that result, so that a mixed imported play is not rewritten.
 */
function sharedResult(draft: PlayDraft): boolean[] {
  const won = draft.together === true;
  const recorded = draft.seats.filter((seat) => seat.seat_id !== null);
  const stands = recorded.some((seat) => seat.winner) === won;
  return draft.seats.map((seat) => (stands && seat.seat_id !== null ? seat.winner : won));
}

/** The winners as ticked: those chosen, or else those suggested. */
export function ticked(draft: PlayDraft, game: Rule): boolean[] {
  if (game.cooperative) return sharedResult(draft);
  if (draft.chosen) return draft.seats.map((seat) => seat.winner);
  const found = suggested(draft, game) ?? [];
  return draft.seats.map((_, position) => found.includes(position));
}

/** Tick or untick one seat, starting from what is shown. */
export function tick(draft: PlayDraft, game: Rule, position: number, winner: boolean): PlayDraft {
  const shown = ticked(draft, game);
  return {
    ...draft,
    chosen: true,
    seats: draft.seats.map((seat, at) => ({
      ...seat,
      winner: at === position ? winner : shown[at]!,
    })),
  };
}

export function everybody(draft: PlayDraft, won: boolean): PlayDraft {
  return {
    ...draft,
    together: won,
    chosen: true,
    seats: draft.seats.map((seat) => ({ ...seat, winner: won })),
  };
}

/** What is still missing, in words, or "". */
export function missing(draft: PlayDraft, game: Rule | undefined, fresh: boolean): string {
  if (!draft.game_id) return "Choose a game";
  if (!draft.seats.length) return "Add at least one person";
  if (!draft.played_on) return "Give the day";
  if (draft.duration.trim() && !/^[1-9][0-9]{0,5}$/.test(draft.duration.trim())) {
    return "Give the time taken in whole minutes";
  }
  if (fresh && game?.cooperative && (!draft.chosen || draft.together === null)) return "Say whether everybody won";
  return "";
}

const shared = (draft: PlayDraft) => ({
  game_id: draft.game_id!,
  place_id: draft.place_id,
  played_on: draft.played_on,
  duration_minutes: draft.duration.trim() ? Number(draft.duration) : null,
  comments: draft.comments || null,
  winner_note: draft.winner_note.trim() || null,
  expansions: draft.expansions,
});

const seatBody = (seat: SeatDraft) => ({
  player_id: seat.player_id,
  score_text: seat.score.trim() ? seat.score : null,
  team: seat.team.trim() || null,
  role: seat.role.trim() || null,
  start_player: seat.start_player,
  new_to_game: seat.new_to_game,
});

/** When Save was pressed, and for a game scored at the table when it began. */
export interface Times {
  entered: number;
  started?: number;
}

/** The body of a new play. Each seat says its winner mark as it was shown. */
export function newBody(id: string, draft: PlayDraft, game: Rule, times: Times) {
  const shown = ticked(draft, game);
  const sheet = draft.sheet ?? null;
  return {
    id,
    ...shared(draft),
    players: draft.seats.map((seat, position) => ({
      ...seatBody(seat),
      winner: shown[position]!,
      ...(sheet ? { cells: seat.cells ?? {} } : {}),
    })),
    ...(sheet ? { sheet_version_id: sheet.version_id, sheet_repeats: draft.repeats ?? {} } : {}),
    entered_at: new Date(times.entered).toISOString(),
    ...(times.started === undefined ? {} : { started_at: new Date(times.started).toISOString() }),
  };
}

/** For `PUT /plays/{id}`. */
export function correctionBody(version: number, draft: PlayDraft, game: Rule = {}) {
  const shown = ticked(draft, game);
  return {
    version,
    ...shared(draft),
    ignored: draft.ignored,
    players: draft.seats.map((seat, position) => ({
      seat_id: seat.seat_id,
      ...seatBody(seat),
      winner: shown[position]!,
    })),
  };
}
