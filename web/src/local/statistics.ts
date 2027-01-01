// statistics.py, said again for the phone's copy. The rules D1 to D12 are those of
// docs/STATISTICS.md; web/tests/statistics-cases.test.ts holds both to the same figures.
import type {
  GamePlays,
  GameStatisticsReply,
  HeadToHeadReply,
  OverviewStatistics,
  PersonRow,
  PersonStatisticsReply,
  Play,
} from "../api/types";
import { fold } from "../lib/words";
import { compare, type Game, type Player, type Snapshot } from "./snapshot";

export interface Filter {
  year?: string | null;
  place_id?: string | null;
  game_id?: string | null;
}

/** D1: an ignored play counts nowhere. A binned one is not in the copy at all. */
const chosen = (found: Snapshot, filter: Filter): Play[] =>
  found.plays.filter(
    (play) =>
      !play.ignored &&
      (!filter.year || play.played_on.slice(0, 4) === filter.year) &&
      (!filter.place_id || play.place_id === filter.place_id) &&
      (!filter.game_id || play.game_id === filter.game_id),
  );

interface Sitting {
  play: Play;
  won: boolean;
  /** D3: without a recorded winner a play is not in a win rate. */
  counted: boolean;
  cooperative: boolean;
}

/** Who was named in a play, each once. D9, D10: nameless players are left out. */
function seated(found: Snapshot, play: Play): Map<string, Sitting> {
  const cooperative = !!found.games.get(play.game_id)?.cooperative;
  const winner = play.players.some((seat) => seat.winner);
  const people = new Map<string, Sitting>();
  for (const seat of play.players) {
    const who = seat.player_id === null ? undefined : found.players.get(seat.player_id);
    if (!who || who.is_anonymous) continue;
    const before = people.get(who.id);
    people.set(who.id, {
      play,
      // D5: in a co-operative game everybody wins or loses.
      won: cooperative ? winner : seat.winner || !!before?.won,
      counted: cooperative || winner,
      cooperative,
    });
  }
  return people;
}

const rate = (wins: number, counted: number) => (counted ? wins / counted : null);

const byFoldedName = (a: string, aId: string, b: string, bId: string) =>
  compare(fold(a), fold(b)) || compare(aId, bId);

type Order = (a: PersonRow, b: PersonRow) => number;

/** D4: shared wins count for each winner. */
function people(found: Snapshot, plays: Play[], order: Order): PersonRow[] {
  const rows = new Map<string, PersonRow>();
  for (const play of plays) {
    for (const [id, sitting] of seated(found, play)) {
      let row = rows.get(id);
      if (!row) {
        const name = found.players.get(id)!.name;
        rows.set(id, (row = { player_id: id, name, plays: 0, counted: 0, wins: 0, win_rate: null }));
      }
      row.plays += 1;
      row.counted += sitting.counted ? 1 : 0;
      row.wins += sitting.counted && sitting.won ? 1 : 0;
    }
  }
  return [...rows.values()]
    .map((row) => ({ ...row, win_rate: rate(row.wins, row.counted) }))
    .sort((a, b) => order(a, b) || byFoldedName(a.name, a.player_id, b.name, b.player_id));
}

/** D12: most played first, then the latest day, then the name. */
function games(found: Snapshot, plays: Play[]): GamePlays[] {
  const rows = new Map<string, GamePlays>();
  for (const play of plays) {
    const game = found.games.get(play.game_id);
    if (!game) continue;
    const row = rows.get(game.id);
    if (!row) {
      rows.set(game.id, {
        game_id: game.id,
        name: game.name,
        plays: 1,
        last_played_on: play.played_on,
      });
    } else {
      row.plays += 1;
      if (compare(play.played_on, row.last_played_on) > 0) row.last_played_on = play.played_on;
    }
  }
  return [...rows.values()].sort(
    (a, b) =>
      b.plays - a.plays ||
      compare(b.last_played_on, a.last_played_on) ||
      byFoldedName(a.name, a.game_id, b.name, b.game_id),
  );
}

const latest = (plays: Play[]) =>
  plays.reduce<string | null>(
    (last, play) => (last === null || compare(play.played_on, last) > 0 ? play.played_on : last),
    null,
  );

export function overview(found: Snapshot, filter: Filter): OverviewStatistics {
  const plays = chosen(found, { year: filter.year, place_id: filter.place_id });
  return {
    plays: plays.length,
    games: games(found, plays),
    people: people(found, plays, (a, b) => b.plays - a.plays),
  };
}

export function game(found: Snapshot, record: Game, filter: Filter): GameStatisticsReply {
  const plays = chosen(found, { ...filter, game_id: record.id });
  // D6, D7, D8: each named seat with a total, by the game's rule as it is now.
  const totals: number[] = [];
  if (!record.no_points) {
    for (const play of plays) {
      for (const seat of play.players) {
        const who = seat.player_id === null ? undefined : found.players.get(seat.player_id);
        if (who && !who.is_anonymous && seat.score_total !== null) totals.push(seat.score_total);
      }
    }
  }
  // Added up in whole thousandths, so that the average is the server's.
  const sum = totals.reduce((total, value) => total + Math.round(value * 1000), 0);
  return {
    game: {
      id: record.id,
      name: record.name,
      cooperative: record.cooperative,
      highest_wins: record.highest_wins,
      no_points: record.no_points,
    },
    plays: plays.length,
    last_played_on: latest(plays),
    best: totals.length
      ? totals.reduce((best, value) =>
          record.highest_wins ? Math.max(best, value) : Math.min(best, value),
        )
      : null,
    average: totals.length ? sum / 1000 / totals.length : null,
    people: people(found, plays, (a, b) => b.plays - a.plays || b.wins - a.wins),
  };
}

export function person(found: Snapshot, record: Player, filter: Filter): PersonStatisticsReply {
  let counted = 0;
  let wins = 0;
  const sat: Play[] = [];
  for (const play of chosen(found, { year: filter.year, place_id: filter.place_id })) {
    const sitting = seated(found, play).get(record.id);
    if (!sitting) continue;
    sat.push(play);
    counted += sitting.counted ? 1 : 0;
    wins += sitting.counted && sitting.won ? 1 : 0;
  }
  return {
    player: { id: record.id, name: record.name },
    plays: sat.length,
    counted,
    wins,
    win_rate: rate(wins, counted),
    games: games(found, sat),
  };
}

/** D11: the plays both sat in. Co-operative ones are left out, and counted as such. */
export function headToHead(
  found: Snapshot,
  a: Player,
  b: Player,
  filter: Filter,
): HeadToHeadReply {
  const reply: HeadToHeadReply = {
    a: { player_id: a.id, name: a.name },
    b: { player_id: b.id, name: b.name },
    counted: 0,
    a_wins: 0,
    b_wins: 0,
    shared: 0,
    neither: 0,
    without_winner: 0,
    co_operative_left_out: 0,
  };
  for (const play of chosen(found, filter)) {
    const table = seated(found, play);
    const first = table.get(a.id);
    const second = table.get(b.id);
    if (!first || !second) continue;
    if (first.cooperative) reply.co_operative_left_out += 1;
    else if (!first.counted) reply.without_winner += 1;
    else {
      reply.counted += 1;
      if (first.won) reply.a_wins += 1;
      if (second.won) reply.b_wins += 1;
      if (first.won && second.won) reply.shared += 1;
      if (!first.won && !second.won) reply.neither += 1;
    }
  }
  return reply;
}
