"""Deleted plays: what is in the bin, and the purge after 30 days.

The link from an import stays when a play is purged: it is what stops the same file from
bringing the play back.
"""

import json
import logging
import sqlite3
from datetime import datetime, timedelta
from typing import Any

from tiebreaker.clock import format_time
from tiebreaker.db import Database

logger = logging.getLogger("tiebreaker")

KEPT = timedelta(days=30)


def listing(connection: sqlite3.Connection) -> list[dict[str, Any]]:
    """Newest deletion first."""
    rows = connection.execute(
        "SELECT p.id, g.name AS game, p.played_on, p.deleted_at FROM plays p"
        " JOIN games g ON g.id = p.game_id WHERE p.deleted_at IS NOT NULL"
        " ORDER BY p.deleted_at DESC, p.id"
    ).fetchall()
    return [
        {
            "id": row["id"],
            "game": row["game"],
            "played_on": row["played_on"],
            "deleted_at": row["deleted_at"],
            "expires_at": format_time(datetime.fromisoformat(row["deleted_at"]) + KEPT),
        }
        for row in rows
    ]


def purge(database: Database, now: datetime) -> int:
    """Remove for good what was deleted more than 30 days ago. History stays."""
    cutoff = format_time(now - KEPT)
    with database.write() as connection:
        gone = [
            row[0]
            for row in connection.execute(
                "SELECT id FROM plays WHERE deleted_at IS NOT NULL AND deleted_at < ?", (cutoff,)
            )
        ]
        ids = json.dumps(gone)
        for table, column in (
            ("score_entries", "play_id"),
            ("play_players", "play_id"),
            ("play_expansions", "play_id"),
            ("play_originals", "play_id"),
            ("plays", "id"),
        ):
            connection.execute(
                f"DELETE FROM {table} WHERE {column} IN (SELECT value FROM json_each(?))",  # noqa: S608
                (ids,),
            )
        # The last item in the feed is the deletion, which other devices still need.
        connection.executemany(
            "DELETE FROM changes WHERE entity_type = 'play' AND entity_id = :id AND seq <"
            " (SELECT MAX(seq) FROM changes WHERE entity_type = 'play' AND entity_id = :id)",
            [{"id": play_id} for play_id in gone],
        )
    return len(gone)
