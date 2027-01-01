"""The statistics, worked out from the plays each time. Nothing is stored.

The definitions (D1 to D12) are in ``docs/STATISTICS.md``.
"""

# The SQL is put together from fixed fragments of this file; every value is a parameter.
# ruff: noqa: S608

import sqlite3
from typing import Any

# Every query starts with these two tables.
_TABLES = """
WITH chosen AS (
  SELECT p.id, p.game_id, p.played_on, g.cooperative, g.highest_wins, g.no_points,
         EXISTS (SELECT 1 FROM play_players w WHERE w.play_id = p.id AND w.winner = 1)
           AS has_winner
  FROM plays p JOIN games g ON g.id = p.game_id
  WHERE p.deleted_at IS NULL AND p.ignored = 0
    AND (:year IS NULL OR substr(p.played_on, 1, 4) = :year)
    AND (:place_id IS NULL OR p.place_id = :place_id)
    AND (:game_id IS NULL OR p.game_id = :game_id)
),
seated AS (  -- one row for each named person in each play (D9, D10)
  SELECT c.id, c.game_id, c.played_on, c.cooperative, s.player_id,
         CASE WHEN c.cooperative = 1 THEN c.has_winner ELSE MAX(s.winner) END AS won,
         (c.cooperative = 1 OR c.has_winner = 1) AS counted
  -- CROSS JOIN keeps the plays outermost, so that nothing has to be sorted to be grouped.
  FROM chosen c
  CROSS JOIN play_players s ON s.play_id = c.id{only}
  JOIN players who ON who.id = s.player_id AND who.is_anonymous = 0
  GROUP BY c.id, s.player_id
)
"""


def _base(only: str = "") -> str:
    """The two tables; ``only`` narrows the people who are looked at."""
    return _TABLES.replace("{only}", only)


def _values(
    year: str | None, place_id: str | None, game_id: str | None = None, **more: str
) -> dict[str, str | None]:
    return {"year": year, "place_id": place_id or None, "game_id": game_id or None, **more}


def _rate(wins: int, counted: int) -> float | None:
    return wins / counted if counted else None


def _totals(
    connection: sqlite3.Connection, values: dict[str, str | None]
) -> tuple[int, str | None]:
    row = connection.execute(
        _base() + "SELECT COUNT(*), MAX(played_on) FROM chosen", values
    ).fetchone()
    return row[0], row[1]


def _people(
    connection: sqlite3.Connection, values: dict[str, str | None], order: str
) -> list[dict[str, Any]]:
    rows = connection.execute(
        _base() + "SELECT t.player_id, w.name, COUNT(*) AS plays, SUM(t.counted) AS counted,"
        " SUM(t.counted AND t.won) AS wins"
        " FROM seated t JOIN players w ON w.id = t.player_id"
        f" GROUP BY t.player_id ORDER BY {order}, fold(w.name), t.player_id",
        values,
    ).fetchall()
    return [dict(row) | {"win_rate": _rate(row["wins"], row["counted"])} for row in rows]


def _games(
    connection: sqlite3.Connection, table: str, values: dict[str, str | None]
) -> list[dict[str, Any]]:
    """Plays of each game, most played first (D12). ``table`` is chosen, or one person's."""
    rows = connection.execute(
        _base(" AND s.player_id = :player_id" if table == "seated" else "")
        + "SELECT t.game_id, g.name, COUNT(*) AS plays, MAX(t.played_on) AS last_played_on"
        f" FROM {table} t JOIN games g ON g.id = t.game_id"
        + " GROUP BY t.game_id ORDER BY plays DESC, last_played_on DESC, fold(g.name), t.game_id",
        values,
    ).fetchall()
    return [dict(row) for row in rows]


def overview(
    connection: sqlite3.Connection, year: str | None, place_id: str | None
) -> dict[str, Any]:
    values = _values(year, place_id)
    return {
        "plays": _totals(connection, values)[0],
        "games": _games(connection, "chosen", values),
        "people": _people(connection, values, "plays DESC"),
    }


def game(
    connection: sqlite3.Connection, found: sqlite3.Row, year: str | None, place_id: str | None
) -> dict[str, Any]:
    values = _values(year, place_id, found["id"])
    plays, last = _totals(connection, values)
    best = average = None
    if not found["no_points"]:
        # Each named seat by itself (D6); an empty or unreadable score has no total.
        pick = "MAX" if found["highest_wins"] else "MIN"
        best, average = connection.execute(
            _base() + f"SELECT {pick}(s.score_total), AVG(s.score_total) FROM chosen c"
            " JOIN play_players s ON s.play_id = c.id"
            " JOIN players who ON who.id = s.player_id AND who.is_anonymous = 0",
            values,
        ).fetchone()
    if best is not None and best.is_integer():
        best = int(best)
    return {
        "game": {
            "id": found["id"],
            "name": found["name"],
            "cooperative": bool(found["cooperative"]),
            "highest_wins": bool(found["highest_wins"]),
            "no_points": bool(found["no_points"]),
        },
        "plays": plays,
        "last_played_on": last,
        "best": best,
        "average": average,
        "people": _people(connection, values, "plays DESC, wins DESC"),
    }


def person(
    connection: sqlite3.Connection, found: sqlite3.Row, year: str | None, place_id: str | None
) -> dict[str, Any]:
    values = _values(year, place_id, player_id=found["id"])
    row = connection.execute(
        _base(" AND s.player_id = :player_id")
        + "SELECT COUNT(*), COALESCE(SUM(counted), 0), COALESCE(SUM(counted AND won), 0)"
        " FROM seated",
        values,
    ).fetchone()
    plays, counted, wins = row
    return {
        "player": {"id": found["id"], "name": found["name"]},
        "plays": plays,
        "counted": counted,
        "wins": wins,
        "win_rate": _rate(wins, counted),
        "games": _games(connection, "seated", values),
    }


def head_to_head(
    connection: sqlite3.Connection,
    a: sqlite3.Row,
    b: sqlite3.Row,
    year: str | None,
    place_id: str | None,
    game_id: str | None,
) -> dict[str, Any]:
    """The plays both sat in (D11). Co-operative ones are left out, and counted as such."""
    values = _values(year, place_id, game_id, a=a["id"], b=b["id"])
    row = connection.execute(
        _base(" AND s.player_id IN (:a, :b)")
        # One row for each play both sat in.
        + ", met AS (SELECT cooperative, counted,"
        " MAX(player_id = :a AND won) AS a_won, MAX(player_id = :b AND won) AS b_won"
        " FROM seated GROUP BY id HAVING COUNT(*) = 2)"
        " SELECT"
        " COALESCE(SUM(cooperative = 0 AND counted), 0) AS counted,"
        " COALESCE(SUM(cooperative = 0 AND counted AND a_won), 0) AS a_wins,"
        " COALESCE(SUM(cooperative = 0 AND counted AND b_won), 0) AS b_wins,"
        " COALESCE(SUM(cooperative = 0 AND counted AND a_won AND b_won), 0) AS shared,"
        " COALESCE(SUM(cooperative = 0 AND counted AND NOT a_won AND NOT b_won), 0) AS neither,"
        " COALESCE(SUM(cooperative = 0 AND NOT counted), 0) AS without_winner,"
        " COALESCE(SUM(cooperative), 0) AS co_operative_left_out"
        " FROM met",
        values,
    ).fetchone()
    return {
        "a": {"player_id": a["id"], "name": a["name"]},
        "b": {"player_id": b["id"], "name": b["name"]},
        **dict(row),
    }
