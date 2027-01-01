// What the server would answer, worked out from the phone's copy.
import { ApiError } from "../api/client";
import type { Pair, PlayReply, PlaySheet, Records, Sheet } from "../api/types";
import type { Account } from "./db";
import { history, namesOf } from "./listing";
import { byName, compare, openFlags, type Snapshot } from "./snapshot";
import * as statistics from "./statistics";

/** The paths the copy can answer. */
export const HANDLED =
  /^\/(records|overview|users|duplicates|sheets(\/[^/?]+)?|plays\/[^/?]+|history|statistics(\/(games\/[^/?]+|people\/[^/?]+|head-to-head))?)(\?|$)/;

const notFound = (message = "There is nothing like that") =>
  new ApiError(404, "not_found", message);

const FIELDS = [
  "name",
  "bgg_id",
  "bgg_name",
  "bgg_year",
  "cooperative",
  "highest_wins",
  "no_points",
  "uses_teams",
  "is_base_game",
  "is_expansion",
  "min_players",
  "max_players",
  "min_minutes",
  "max_minutes",
] as const;

function tally(entries: [string | null, string][]) {
  const found = new Map<string, { plays: number; last: string }>();
  for (const [id, day] of entries) {
    if (id === null) continue;
    const held = found.get(id);
    if (!held) found.set(id, { plays: 1, last: day });
    else {
      held.plays += 1;
      if (compare(day, held.last) > 0) held.last = day;
    }
  }
  return (id: string) => ({
    plays: found.get(id)?.plays ?? 0,
    last_played_on: found.get(id)?.last ?? null,
  });
}

function records(found: Snapshot): Records {
  const plays = found.plays;
  const games = tally(plays.map((play) => [play.game_id, play.played_on]));
  const players = tally(
    plays.flatMap((play) =>
      [...new Set(play.players.map((seat) => seat.player_id))].map(
        (id): [string | null, string] => [id, play.played_on],
      ),
    ),
  );
  const places = tally(plays.map((play) => [play.place_id, play.played_on]));
  const uses = tally(
    plays.flatMap((play) =>
      play.expansions.map((used): [string, string] => [used.game_id, play.played_on]),
    ),
  );
  return {
    games: [...found.games.values()].sort(byName).map((game) => ({
      id: game.id,
      version: game.version,
      ...(Object.fromEntries(FIELDS.map((name) => [name, game[name]])) as unknown as Pick<
        typeof game,
        (typeof FIELDS)[number]
      >),
      as_expansion: uses(game.id).plays,
      ...games(game.id),
    })),
    players: [...found.players.values()].sort(byName).map((player) => ({
      id: player.id,
      version: player.version,
      name: player.name,
      is_anonymous: player.is_anonymous,
      user_id: player.user_id,
      ...players(player.id),
    })),
    places: [...found.places.values()].sort(byName).map((place) => ({
      id: place.id,
      version: place.version,
      name: place.name,
      ...places(place.id),
    })),
    years: [...new Set(plays.map((play) => play.played_on.slice(0, 4)))].sort(compare).reverse(),
  };
}

function sheetOf(found: Snapshot, play: PlayReply["play"]): PlaySheet | null {
  for (const sheet of found.sheets.values()) {
    const version = sheet.versions.find((item) => item.id === play.sheet_version_id);
    if (!version) continue;
    return {
      sheet_id: sheet.id,
      name: sheet.name,
      version_id: version.id,
      number: version.number,
      is_latest: version.number === Math.max(...sheet.versions.map((item) => item.number)),
      layout: version.layout,
      expansion_bgg_ids: play.expansions
        .flatMap((used) => found.games.get(used.game_id)?.bgg_id ?? [])
        .sort((a, b) => a - b),
    };
  }
  return null;
}

function shown(found: Snapshot, id: string): PlayReply {
  const play = found.byId.get(id);
  if (!play) throw notFound("There is no such play");
  return { play, names: namesOf(found, play), sheet: sheetOf(found, play) };
}

const sheetsOf = (found: Snapshot, gameId: string): Sheet[] =>
  [...found.sheets.values()]
    .filter((sheet) => sheet.game_id === gameId)
    .sort((a, b) => Number(b.is_usual) - Number(a.is_usual) || byName(a, b));

function pairs(found: Snapshot): Pair[] {
  return openFlags(found).map((flag) => ({
    id: flag.id,
    version: flag.version,
    plays: [flag.first_id, flag.second_id].map((id, at) => ({
      ...shown(found, id),
      recorded_by: flag.recorded_by[at] ?? null,
    })),
  }));
}

/** A person with a name, or a game. */
function record<T>(records: Map<string, T>, id: string): T {
  const found = records.get(id);
  if (!found || (found as { is_anonymous?: boolean }).is_anonymous) throw notFound();
  return found;
}

/** The reply to a path of `HANDLED`, or undefined when only the server can give one. */
export function answer(path: string, found: Snapshot, account: Account): unknown {
  if (!HANDLED.test(path)) return undefined;
  const url = new URL(path, "http://copy");
  const query = (name: string) => url.searchParams.get(name) || null;
  const [, first, second, third] = url.pathname.split("/").map(decodeURIComponent);
  const filter = { year: query("year"), place_id: query("place_id"), game_id: query("game_id") };

  switch (first) {
    case "records":
      return records(found);
    case "overview": {
      const days = found.plays.map((play) => play.played_on).sort(compare);
      return {
        plays: found.plays.length,
        games: found.games.size,
        players: found.players.size,
        places: found.places.size,
        last_played_on: days.at(-1) ?? null,
        version: account.version,
      };
    }
    case "users":
      return found.users;
    case "duplicates":
      return { pairs: pairs(found) };
    case "plays":
      return shown(found, second!);
    case "sheets": {
      if (!second) return { sheets: sheetsOf(found, query("game_id") ?? "") };
      const sheet = found.sheets.get(second);
      if (!sheet) throw notFound("There is no such sheet");
      return { sheet };
    }
    case "history":
      return history(
        found,
        {
          ...filter,
          q: url.searchParams.get("q") ?? "",
          player_id: query("player_id"),
          expansion_id: query("expansion_id"),
        },
        Number(query("offset") ?? 0),
        Number(query("limit") ?? 100),
      );
    case "statistics":
      if (!second) return statistics.overview(found, filter);
      if (second === "games") {
        return statistics.game(found, record(found.games, third!), filter);
      }
      if (second === "people") {
        return statistics.person(found, record(found.players, third!), filter);
      }
      if (query("a") === query("b")) {
        throw new ApiError(422, "same_person", "Choose two different people");
      }
      return statistics.headToHead(
        found,
        record(found.players, query("a") ?? ""),
        record(found.players, query("b") ?? ""),
        filter,
      );
    default:
      return undefined;
  }
}
