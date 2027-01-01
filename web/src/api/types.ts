export interface User {
  id: string;
  username: string;
  display_name: string;
  is_admin: boolean;
  version: number;
}

export interface Overview {
  plays: number;
  games: number;
  players: number;
  places: number;
  last_played_on: string | null;
  version: string;
}


export interface BackupStatus {
  running: boolean;
  last: {
    name: string;
    kind: string;
    made_at: string;
    bytes: number;
    plays: number;
    games: number;
  } | null;
  kept: number;
  damaged: string[];
  problem: { at: string; message: string } | null;
  attention: "" | "failed" | "old" | "none";
  next_at: string;
  time_zone: string;
}

export interface HistorySeat {
  name: string;
  score_text: string | null;
  winner: boolean;
}

export interface HistoryItem {
  id: string;
  version: number;
  played_on: string;
  game_id: string;
  game: string;
  place: string | null;
  ignored: boolean;
  online: boolean;
  cooperative: boolean;
  player_count: number;
  expansions: string[];
  has_notes: boolean;
  players: HistorySeat[];
}

export interface Seat {
  id: string;
  position: number;
  player_id: string | null;
  name: string | null;
  score_text: string | null;
  score_total: number | null;
  winner: boolean;
  team: string | null;
  role: string | null;
  start_player: boolean;
  new_to_game: boolean;
}

export interface Play {
  id: string;
  version: number;
  game_id: string;
  place_id: string | null;
  sheet_version_id: string | null;
  played_on: string;
  entered_at: string | null;
  duration_minutes: number | null;
  comments: string | null;
  winner_note: string | null;
  ignored: boolean;
  online: boolean;
  manual_winner: boolean;
  deleted_at: string | null;
  players: Seat[];
  expansions: { game_id: string }[];
}

export interface Names {
  games: Record<string, string>;
  players: Record<string, string>;
  places: Record<string, string>;
}

export interface PlayReply {
  play: Play;
  names: Names;
}

export interface RecordRow {
  id: string;
  version: number;
  name: string;
  plays: number;
  last_played_on: string | null;
}

export interface GameRecord extends RecordRow {
  cooperative: boolean;
  highest_wins: boolean;
  no_points: boolean;
  is_expansion: boolean;
  as_expansion: number;
}

export interface PlayerRecord extends RecordRow {
  is_anonymous: boolean;
  user_id: string | null;
}

export interface Records {
  games: GameRecord[];
  players: PlayerRecord[];
  places: RecordRow[];
  years: string[];
}

export interface BinItem {
  id: string;
  game: string;
  played_on: string;
  deleted_at: string;
  expires_at: string;
}

export interface PersonRow {
  player_id: string;
  name: string;
  plays: number;
  counted: number;
  wins: number;
  win_rate: number | null;
}

export interface GamePlays {
  game_id: string;
  name: string;
  plays: number;
  last_played_on: string;
}

export interface OverviewStatistics {
  plays: number;
  games: GamePlays[];
  people: PersonRow[];
}

export interface GameStatisticsReply {
  game: { id: string; name: string; cooperative: boolean; highest_wins: boolean; no_points: boolean };
  plays: number;
  last_played_on: string | null;
  best: number | null;
  average: number | null;
  people: PersonRow[];
}

export interface PersonStatisticsReply {
  player: { id: string; name: string };
  plays: number;
  counted: number;
  wins: number;
  win_rate: number | null;
  games: GamePlays[];
}

export interface HeadToHeadReply {
  a: { player_id: string; name: string };
  b: { player_id: string; name: string };
  counted: number;
  a_wins: number;
  b_wins: number;
  shared: number;
  neither: number;
  without_winner: number;
  co_operative_left_out: number;
}

export type Kind = "game" | "player" | "place" | "play";

export interface PreviewPlay {
  uuid: string;
  played_on: string;
  game: string;
  cooperative?: boolean;
  duration_minutes?: number;
  seats?: number;
}

export interface Preview {
  digest: string;
  counts: Record<Kind, Record<"new" | "same" | "changed" | "deleted_here" | "unusable", number>>;
  players: {
    uuid: string;
    name: string;
    is_anonymous: boolean;
    plays: number;
    is_exporter: boolean;
    user_id: string | null;
  }[];
  changed: {
    kind: Kind;
    uuid: string;
    label: string;
    edited_here: boolean;
    shown: { field: string; old: string; new: string }[];
  }[];
  likely_duplicates: { played_on: string; game: string }[];
  long_durations: PreviewPlay[];
  unknown_players: PreviewPlay[];
  without_winner: PreviewPlay[];
  ignored: PreviewPlay[];
  odd: { code: string; kind: Kind; label: string; detail: string | null }[];
  left_out: Record<string, number>;
  deleted_objects: Record<string, { total: number; here: number }>;
}

export interface Imported {
  import_id: string | null;
  added: Record<Kind, number>;
  changed: Record<Kind, number>;
}
