"""Games, players and places: the lists to choose from."""

import sqlite3
from typing import Any

from fastapi import APIRouter

from tiebreaker import store
from tiebreaker.db import DatabaseDep
from tiebreaker.security.sessions import CurrentUser

router = APIRouter(prefix="/api/v1")

# The live plays of each record: how many, and the latest day.
_PLAYS = {
    "games": "SELECT game_id AS id, COUNT(*) AS plays, MAX(played_on) AS last FROM plays"
    " WHERE deleted_at IS NULL GROUP BY game_id",
    "players": "SELECT s.player_id AS id, COUNT(DISTINCT p.id) AS plays, MAX(p.played_on) AS last"
    " FROM play_players s JOIN plays p ON p.id = s.play_id"
    " WHERE p.deleted_at IS NULL GROUP BY s.player_id",
    "places": "SELECT place_id AS id, COUNT(*) AS plays, MAX(played_on) AS last FROM plays"
    " WHERE deleted_at IS NULL GROUP BY place_id",
}
_KINDS = {"games": "game", "players": "player", "places": "place"}


def listed(connection: sqlite3.Connection, table: str) -> list[dict[str, Any]]:
    """Every live record of one kind, by name."""
    kind = _KINDS[table]
    fields = ("id", "version", *store.FIELDS[kind])
    columns = [f"r.{name}" for name in fields]
    join = f"LEFT JOIN ({_PLAYS[table]}) n ON n.id = r.id"
    if table == "games":
        columns.append("COALESCE(x.uses, 0) AS as_expansion")
        join += (
            " LEFT JOIN (SELECT e.game_id AS id, COUNT(*) AS uses FROM play_expansions e"
            " JOIN plays p ON p.id = e.play_id WHERE p.deleted_at IS NULL GROUP BY e.game_id)"
            " x ON x.id = r.id"
        )
    if table == "players":
        columns.append("r.user_id")
    rows = connection.execute(
        f"SELECT {', '.join(columns)}, COALESCE(n.plays, 0) AS plays,"  # noqa: S608
        f" n.last AS last_played_on FROM {table} r {join}"
        " WHERE r.deleted_at IS NULL ORDER BY fold(r.name), r.id"
    ).fetchall()
    return [{name: store.plain(name, row[name]) for name in row.keys()} for row in rows]  # noqa: SIM118


@router.get("/records")
def records(user: CurrentUser, database: DatabaseDep) -> dict[str, Any]:
    with database.read() as connection:
        found: dict[str, Any] = {table: listed(connection, table) for table in _KINDS}
        found["years"] = [
            row[0]
            for row in connection.execute(
                "SELECT DISTINCT substr(played_on, 1, 4) FROM plays"
                " WHERE deleted_at IS NULL ORDER BY 1 DESC"
            )
        ]
    return found
