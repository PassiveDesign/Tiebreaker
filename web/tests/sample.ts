// Invented records and plays for the screen tests.
import type { PlayReply, Records } from "../src/api/types";

const row = { version: 1, plays: 1, last_played_on: "2025-05-01" };
const game = {
  ...row,
  cooperative: false,
  highest_wins: true,
  no_points: false,
  is_expansion: false,
  as_expansion: 0,
    bgg_id: null,
};

export const records: Records = {
  games: [
    { ...game, id: "g1", name: "Example Game" },
    { ...game, id: "g2", name: "Together", cooperative: true },
  ],
  players: [
    { ...row, id: "p1", name: "One", is_anonymous: false, user_id: "u1" },
    { ...row, id: "p2", name: "Two", is_anonymous: false, user_id: null },
  ],
  places: [{ ...row, id: "c1", name: "Home" }],
  years: ["2025"],
};

const seat = {
  position: 0,
  name: null,
  score_total: null,
  team: null,
  role: null,
  start_player: false,
  new_to_game: false,
};

export const reply: PlayReply = {
  play: {
    id: "y1",
    version: 3,
    game_id: "g1",
    place_id: "c1",
    sheet_version_id: null,
  sheet_repeats: null,
  started_at: null,
  finished_at: null,
  cells: [],
    played_on: "2025-05-01",
    entered_at: null,
    duration_minutes: 40,
    comments: null,
    winner_note: "more coins",
    ignored: false,
    online: false,
    manual_winner: true,
    deleted_at: null,
    players: [
      { ...seat, id: "s1", player_id: "p1", score_text: "3+4", winner: false },
      { ...seat, id: "s2", player_id: "p2", score_text: "9", winner: true },
    ],
    expansions: [],
  },
  names: { games: { g1: "Example Game" }, players: { p1: "One", p2: "Two" }, places: { c1: "Home" } },
  sheet: null,
};
