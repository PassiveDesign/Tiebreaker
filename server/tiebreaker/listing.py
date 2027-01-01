"""The history as a list: filtered, searched, counted and cut into pages.

A page takes the same few statements however long it is.
"""

import json
import sqlite3
from dataclasses import dataclass
from typing import Any

from tiebreaker.text import fold

MAX_WORDS = 8
NOBODY = "Someone"
# Written as in the index ``plays_history``, so that no page is sorted.
ORDER = "p.played_on DESC, COALESCE(p.entered_at, p.played_at, '') DESC, p.id DESC"


@dataclass(frozen=True)
class Filters:
    q: str = ""
    game_id: str | None = None
    player_id: str | None = None
    place_id: str | None = None
    year: str | None = None
    expansion_id: str | None = None


def _matching(connection: sqlite3.Connection, table: str, word: str) -> str:
    """The ids, as a JSON list, of the records whose name holds the word."""
    rows = connection.execute(
        f"SELECT id FROM {table} WHERE instr(fold(name), ?) > 0",  # noqa: S608
        (word,),
    )
    return json.dumps([row[0] for row in rows])


def _where(connection: sqlite3.Connection, filters: Filters) -> tuple[str, list[str]]:
    clauses = ["p.deleted_at IS NULL"]
    values: list[str] = []

    def add(clause: str, *more: str) -> None:
        clauses.append(clause)
        values.extend(more)

    if filters.game_id is not None:
        add("p.game_id = ?", filters.game_id)
    if filters.place_id is not None:
        add("p.place_id = ?", filters.place_id)
    if filters.year is not None:
        add("p.played_on BETWEEN ? AND ?", f"{filters.year}-01-01", f"{filters.year}-12-31")
    if filters.player_id is not None:
        add(
            "EXISTS (SELECT 1 FROM play_players s WHERE s.play_id = p.id AND s.player_id = ?)",
            filters.player_id,
        )
    if filters.expansion_id is not None:
        add(
            "EXISTS (SELECT 1 FROM play_expansions e WHERE e.play_id = p.id AND e.game_id = ?)",
            filters.expansion_id,
        )
    # Names are looked up first, in the small tables.
    for word in [fold(part) for part in filters.q.split()][:MAX_WORDS]:
        games = _matching(connection, "games", word)
        players = _matching(connection, "players", word)
        places = _matching(connection, "places", word)
        add(
            "(p.game_id IN (SELECT value FROM json_each(?))"
            " OR p.place_id IN (SELECT value FROM json_each(?))"
            " OR EXISTS (SELECT 1 FROM play_players s WHERE s.play_id = p.id AND"
            " (s.player_id IN (SELECT value FROM json_each(?))"
            " OR instr(fold(s.name_on_play), ?) > 0))"
            " OR EXISTS (SELECT 1 FROM play_expansions e WHERE e.play_id = p.id"
            " AND e.game_id IN (SELECT value FROM json_each(?)))"
            " OR instr(fold(p.comments), ?) > 0 OR instr(fold(p.winner_note), ?) > 0)",
            games,
            places,
            players,
            word,
            games,
            word,
            word,
        )
    return " AND ".join(clauses), values


def _page_query(where: str) -> str:
    # CROSS JOIN keeps the plays as the outer loop, and with them the order of the index.
    return (
        "SELECT p.id, p.version, p.played_on, p.game_id, g.name AS game, g.cooperative,"  # noqa: S608
        " l.name AS place, p.ignored, p.online,"
        " COALESCE(p.comments, '') <> '' OR COALESCE(p.winner_note, '') <> '' AS has_notes"
        " FROM plays p CROSS JOIN games g ON g.id = p.game_id"
        " LEFT JOIN places l ON l.id = p.place_id"
        f" WHERE {where} ORDER BY {ORDER} LIMIT ? OFFSET ?"
    )


def history(
    connection: sqlite3.Connection, filters: Filters, offset: int, limit: int
) -> dict[str, Any]:
    where, values = _where(connection, filters)
    total = connection.execute(
        f"SELECT COUNT(*) FROM plays p WHERE {where}",  # noqa: S608
        values,
    ).fetchone()[0]
    rows = connection.execute(_page_query(where), (*values, limit, offset)).fetchall()
    ids = json.dumps([row["id"] for row in rows])
    seats: dict[str, list[dict[str, Any]]] = {row["id"]: [] for row in rows}
    for seat in connection.execute(
        "SELECT s.play_id, s.score_text, s.winner,"
        " CASE WHEN w.is_anonymous = 0 THEN w.name ELSE COALESCE(s.name_on_play, ?) END AS name"
        " FROM play_players s LEFT JOIN players w ON w.id = s.player_id"
        " WHERE s.play_id IN (SELECT value FROM json_each(?)) ORDER BY s.play_id, s.position",
        (NOBODY, ids),
    ):
        seats[seat["play_id"]].append(
            {
                "name": seat["name"],
                "score_text": seat["score_text"],
                "winner": bool(seat["winner"]),
            }
        )
    expansions: dict[str, list[str]] = {row["id"]: [] for row in rows}
    for used in connection.execute(
        "SELECT e.play_id, g.name FROM play_expansions e JOIN games g ON g.id = e.game_id"
        " WHERE e.play_id IN (SELECT value FROM json_each(?)) ORDER BY e.play_id, g.name",
        (ids,),
    ):
        expansions[used["play_id"]].append(used["name"])
    items = [
        {
            "id": row["id"],
            "version": row["version"],
            "played_on": row["played_on"],
            "game_id": row["game_id"],
            "game": row["game"],
            "place": row["place"],
            "ignored": bool(row["ignored"]),
            "online": bool(row["online"]),
            "cooperative": bool(row["cooperative"]),
            "player_count": len(seats[row["id"]]),
            "expansions": expansions[row["id"]],
            "has_notes": bool(row["has_notes"]),
            "players": seats[row["id"]],
        }
        for row in rows
    ]
    return {"items": items, "total": total}


def names_of(connection: sqlite3.Connection, play: dict[str, Any]) -> dict[str, dict[str, str]]:
    """The name of each game, player and place a play mentions."""
    wanted = {
        "games": [play["game_id"], *(item["game_id"] for item in play["expansions"])],
        "players": [seat["player_id"] for seat in play["players"] if seat["player_id"]],
        "places": [play["place_id"]] if play["place_id"] else [],
    }
    return {
        table: dict(
            connection.execute(
                f"SELECT id, name FROM {table}"  # noqa: S608
                " WHERE id IN (SELECT value FROM json_each(?))",
                (json.dumps(ids),),
            ).fetchall()
        )
        for table, ids in wanted.items()
    }
