// The records of the copy, with what waits to upload laid over them, in the shapes the
// server answers with.
import type { Cell, Play, Seat, Sheet, User } from "../api/types";
import { parse } from "../lib/scores";
import { total as sheetTotal } from "../lib/sheet";
import { suggestWinners } from "../lib/winners";
import { fold } from "../lib/words";
import type { Queued, Stored } from "./db";

export interface Game {
  id: string;
  version: number;
  name: string;
  bgg_id: number | null;
  bgg_name: string | null;
  bgg_year: number | null;
  cooperative: boolean;
  highest_wins: boolean;
  no_points: boolean;
  uses_teams: boolean;
  is_base_game: boolean;
  is_expansion: boolean;
  min_players: number | null;
  max_players: number | null;
  min_minutes: number | null;
  max_minutes: number | null;
}

export interface Player {
  id: string;
  version: number;
  name: string;
  is_anonymous: boolean;
  user_id: string | null;
}

export interface Place {
  id: string;
  version: number;
  name: string;
}

export interface Flag {
  id: string;
  version: number;
  first_id: string;
  second_id: string;
  state: "open" | "both" | "one";
  created_at: string;
  recorded_by: (string | null)[];
}

export interface Snapshot {
  games: Map<string, Game>;
  players: Map<string, Player>;
  places: Map<string, Place>;
  sheets: Map<string, Sheet>;
  /** Live plays, newest first, in the order of the history. */
  plays: Play[];
  byId: Map<string, Play>;
  users: User[];
  flags: Flag[];
}

/** By code points, as SQLite and Python order text. */
export function compare(a: string, b: string): number {
  const left = a[Symbol.iterator]();
  const right = b[Symbol.iterator]();
  for (;;) {
    const x = left.next();
    const y = right.next();
    if (x.done || y.done) return x.done ? (y.done ? 0 : -1) : 1;
    const difference = x.value.codePointAt(0)! - y.value.codePointAt(0)!;
    if (difference) return difference;
  }
}

/** By name without capitals and marks, then by id. */
export const byName = (a: { id: string; name: string }, b: { id: string; name: string }): number =>
  compare(fold(a.name), fold(b.name)) || compare(a.id, b.id);

const within = (play: Play) => play.entered_at ?? (play as { played_at?: string }).played_at ?? "";

/** Newest first: the day, the time of entry, the id. */
const newest = (a: Play, b: Play): number =>
  compare(b.played_on, a.played_on) || compare(within(b), within(a)) || compare(b.id, a.id);

const two = (value: number) => String(value).padStart(2, "0");

/** The phone's local time as the server writes a time of entry. */
const local = (moment: Date) =>
  `${moment.getFullYear()}-${two(moment.getMonth() + 1)}-${two(moment.getDate())} ` +
  `${two(moment.getHours())}:${two(moment.getMinutes())}:${two(moment.getSeconds())}`;

const utc = (moment: Date) => moment.toISOString().replace(/\.\d{3}Z$/, "Z");

interface SentSeat {
  player_id: string;
  score_text?: string | null;
  winner?: boolean;
  team?: string | null;
  role?: string | null;
  start_player?: boolean;
  new_to_game?: boolean;
  cells?: Record<string, string> | null;
}

interface SentPlay {
  game_id: string;
  place_id?: string | null;
  played_on: string;
  duration_minutes?: number | null;
  comments?: string | null;
  winner_note?: string | null;
  expansions?: string[];
  players: SentSeat[];
  sheet_version_id?: string | null;
  sheet_repeats?: Record<string, number> | null;
  started_at?: string | null;
  entered_at?: string | null;
}

/** A queued play in the form the server will give it. */
function queuedPlay(entry: Queued, found: Snapshot, same: Map<string, string>): Play {
  const sent = entry.data as unknown as SentPlay;
  const game = found.games.get(sent.game_id);
  const version = sent.sheet_version_id ?? null;
  const layout = version
    ? [...found.sheets.values()]
        .flatMap((sheet) => sheet.versions)
        .find((item) => item.id === version)?.layout
    : undefined;
  const cells: Cell[] = [];
  const players: Seat[] = sent.players.map((seat, position) => {
    const id = `${entry.id}:${position}`;
    const mine: Record<string, string> = {};
    for (const [address, typed] of Object.entries(seat.cells ?? {})) {
      const score = parse(typed);
      if (score.text === null) continue;
      mine[address] = score.text;
      cells.push({
        play_player_id: id,
        source_key: null,
        cell: address,
        value_text: score.text,
        value_total: score.total,
      });
    }
    let score = parse(seat.score_text ?? null);
    if (layout && Object.keys(mine).length) {
      const sum = sheetTotal(layout, mine);
      score = parse(sum === null ? null : String(sum));
    }
    return {
      id,
      position,
      player_id: same.get(seat.player_id) ?? seat.player_id,
      name: null,
      score_text: score.text,
      score_total: score.total,
      winner: seat.winner ?? false,
      team: seat.team || null,
      role: seat.role || null,
      rank: null,
      new_to_game: seat.new_to_game ?? false,
      start_player: seat.start_player ?? false,
      seat_order: null,
      start_position: null,
      team_role: null,
    } as Seat;
  });
  const suggested = suggestWinners(
    game ?? {},
    players.map((seat) => ({ total: seat.score_total, team: seat.team })),
  );
  const chosen = sent.players.some((seat) => seat.winner !== undefined);
  if (!chosen) players.forEach((seat, at) => (seat.winner = !!suggested?.includes(at)));
  const winners = players.flatMap((seat, at) => (seat.winner ? [at] : []));
  const entered = sent.entered_at ? new Date(sent.entered_at) : new Date(entry.queued_at);
  const began = sent.started_at ? new Date(sent.started_at) : null;
  const live = !!sent.entered_at && !!began && began <= entered;
  const repeats = Object.fromEntries(
    Object.entries(sent.sheet_repeats ?? {}).filter(([, number]) => number > 1),
  );
  cells.sort(
    (a, b) => compare(a.cell, b.cell) || compare(a.play_player_id!, b.play_player_id!),
  );
  return {
    id: entry.id,
    version: 0,
    game_id: sent.game_id,
    place_id: sent.place_id ?? null,
    sheet_version_id: version,
    sheet_repeats: Object.keys(repeats).length ? repeats : null,
    played_on: sent.played_on,
    played_at: null,
    entered_at: local(entered),
    started_at: live ? utc(began) : null,
    finished_at: live ? utc(entered) : null,
    duration_minutes: sent.duration_minutes ?? null,
    rounds: null,
    board: null,
    comments: sent.comments || null,
    ignored: false,
    manual_winner: chosen && winners.join() !== (suggested ?? []).join(),
    uses_teams: players.some((seat) => seat.team),
    online: false,
    scoring_setting: null,
    winner_note: sent.winner_note || null,
    bgg_play_id: null,
    deleted_at: null,
    waiting: true,
    players,
    expansions: [...(sent.expansions ?? [])]
      .sort(compare)
      .map((game_id) => ({ game_id, bgg_play_id: null })),
    cells,
  } as Play;
}

const RECORD_DEFAULTS = {
  game: {
    bgg_id: null,
    bgg_name: null,
    bgg_year: null,
    cooperative: false,
    highest_wins: true,
    no_points: false,
    uses_teams: false,
    is_expansion: false,
    min_players: null,
    max_players: null,
    min_minutes: null,
    max_minutes: null,
  },
  player: { is_anonymous: false, user_id: null },
  place: {},
};

export function snapshot(records: readonly Stored[], queue: readonly Queued[]): Snapshot {
  const found: Snapshot = {
    games: new Map(),
    players: new Map(),
    places: new Map(),
    sheets: new Map(),
    plays: [],
    byId: new Map(),
    users: [],
    flags: [],
  };
  /** Ids the copy already knows, also as deleted. */
  const known = new Set<string>();
  for (const record of records) {
    known.add(record.id);
    const data = record.data as never;
    if (!data) continue;
    if (record.type === "game") found.games.set(record.id, data);
    else if (record.type === "player") found.players.set(record.id, data);
    else if (record.type === "place") found.places.set(record.id, data);
    else if (record.type === "sheet") found.sheets.set(record.id, data);
    else if (record.type === "user") found.users.push(data);
    else if (record.type === "duplicate") found.flags.push(data);
    // A join rewrites binned plays too, and the feed then carries one: it stays in the bin.
    else if (record.type === "play" && !(data as Play).deleted_at) {
      // Feed rows of an older version lack what was added since.
      const added = { sheet_repeats: null, started_at: null, finished_at: null };
      found.byId.set(record.id, Object.assign(added, data as Play));
    }
  }
  // Two phones may each have made the player of one login: the server keeps the first.
  const logins = new Map<string, string>();
  for (const player of found.players.values()) {
    if (player.user_id) logins.set(player.user_id, player.id);
  }
  const same = new Map<string, string>();
  for (const entry of queue) {
    if (entry.type === "play" || known.has(entry.id)) continue;
    const data = entry.data as { name: string; user_id?: string | null };
    const record = { ...RECORD_DEFAULTS[entry.type], ...data, id: entry.id, version: 0 };
    if (entry.type === "game") {
      const game = record as unknown as Game;
      found.games.set(entry.id, { ...game, is_base_game: !game.is_expansion });
    } else if (entry.type === "place") {
      found.places.set(entry.id, record);
    } else if (data.user_id && logins.has(data.user_id)) {
      same.set(entry.id, logins.get(data.user_id)!);
    } else {
      found.players.set(entry.id, record as unknown as Player);
      if (data.user_id) logins.set(data.user_id, entry.id);
    }
  }
  for (const entry of queue) {
    if (entry.type !== "play" || entry.state === "refused" || known.has(entry.id)) continue;
    found.byId.set(entry.id, queuedPlay(entry, found, same));
  }
  found.plays = [...found.byId.values()].sort(newest);
  found.users.sort((a, b) => compare(a.username.toLowerCase(), b.username.toLowerCase()));
  return found;
}

/** The open pairs with both plays here, newest first. */
export const openFlags = (found: Snapshot): Flag[] =>
  found.flags
    .filter(
      (flag) =>
        flag.state === "open" && found.byId.has(flag.first_id) && found.byId.has(flag.second_id),
    )
    .sort((a, b) => compare(b.created_at, a.created_at) || compare(b.id, a.id));
