"""Two plays that may be one game, as when two phones scored it offline (hard problem 8).

Nothing is changed in either play, and both count until a person chooses.
"""

import sqlite3
from collections import Counter
from datetime import datetime
from typing import Any

from tiebreaker import store
from tiebreaker.clock import format_time
from tiebreaker.ids import canonical_id
from tiebreaker.recorder import record
from tiebreaker.text import fold

NAMELESS = "?"


def _seats(connection: sqlite3.Connection, play_id: str) -> list[tuple[str, float | None]]:
    """The name as it is compared and the total of each seat. A guest added on two phones has
    two ids and one name.
    """
    rows = connection.execute(
        "SELECT CASE WHEN w.is_anonymous = 0 THEN w.name END, s.score_total FROM play_players s"
        " LEFT JOIN players w ON w.id = s.player_id WHERE s.play_id = ?",
        (play_id,),
    ).fetchall()
    return [(NAMELESS if name is None else fold(name), total) for name, total in rows]


def _same_people(a: Counter[str], b: Counter[str]) -> bool:
    small, large = sorted((a, b), key=Counter.total)
    return a == b or (small.total() >= 2 and small <= large)


def _equal_totals(a: list[tuple[str, float | None]], b: list[tuple[str, float | None]]) -> bool:
    """Every pair of the smaller play is in the larger, and one of them has a total."""
    small, large = sorted((Counter(a), Counter(b)), key=Counter.total)
    return small <= large and any(total is not None for _, total in small)


def recorded_by(connection: sqlite3.Connection, play_id: str) -> str | None:
    row = connection.execute(
        "SELECT user_id FROM history WHERE entity_type = 'play' AND entity_id = ?"
        " AND action = 'create' ORDER BY id LIMIT 1",
        (play_id,),
    ).fetchone()
    return None if row is None else str(row[0])


def form(connection: sqlite3.Connection, flag_id: str) -> store.Form:
    """A flag as the feed and the API hand it out."""
    row = connection.execute("SELECT * FROM duplicates WHERE id = ?", (flag_id,)).fetchone()
    found: dict[str, Any] = dict(row)
    found["recorded_by"] = [
        recorded_by(connection, found["first_id"]),
        recorded_by(connection, found["second_id"]),
    ]
    return found


def flag(
    connection: sqlite3.Connection, user_id: str, now: datetime, play: store.Form
) -> list[str]:
    """Flag each live play that may be the same game as this new one; their ids."""
    name = fold(
        connection.execute("SELECT name FROM games WHERE id = ?", (play["game_id"],)).fetchone()[0]
    )
    began, ended = play["started_at"], play["finished_at"]
    others = connection.execute(
        "SELECT p.id, p.played_on, p.started_at, p.finished_at FROM plays p"
        " JOIN games g ON g.id = p.game_id"
        " WHERE p.deleted_at IS NULL AND p.id <> :id"
        " AND (p.game_id = :game OR fold(g.name) = :name)"
        " AND (p.played_on = :day OR (p.started_at < :ended AND :began < p.finished_at))"
        " ORDER BY p.id",
        {
            "id": play["id"],
            "game": play["game_id"],
            "name": name,
            "day": play["played_on"],
            "began": began,
            "ended": ended,
        },
    ).fetchall()
    if not others:
        return []
    mine = _seats(connection, play["id"])
    people = Counter(name for name, _ in mine)
    login = recorded_by(connection, play["id"])
    found = []
    for other in others:
        theirs = _seats(connection, other["id"])
        if not _same_people(people, Counter(name for name, _ in theirs)):
            continue
        timed = began is not None and other["started_at"] is not None
        overlap = timed and began < other["finished_at"] and other["started_at"] < ended
        if not (
            overlap
            or recorded_by(connection, other["id"]) != login
            # Timed and apart, they are two games, one after the other.
            or (not (timed and not overlap) and _equal_totals(mine, theirs))
        ):
            continue
        flag_id = canonical_id(None)
        stamp = format_time(now)
        first, second = sorted((play["id"], other["id"]))
        connection.execute(
            "INSERT INTO duplicates (id, first_id, second_id, created_at, updated_at)"
            " VALUES (?, ?, ?, ?, ?)",
            (flag_id, first, second, stamp, stamp),
        )
        record(
            connection,
            actor_id=user_id,
            at=now,
            entity_type="duplicate",
            entity_id=flag_id,
            version=1,
            action="create",
            before=None,
            after=form(connection, flag_id),
        )
        found.append(other["id"])
    return found
