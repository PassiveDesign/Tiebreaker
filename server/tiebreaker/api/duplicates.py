"""Pairs of plays that may be one game: list them, and say which they are."""

import sqlite3
from typing import Any, Literal

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict

from tiebreaker import store, twice
from tiebreaker.api.plays import bin_play, shown
from tiebreaker.clock import ClockDep, format_time
from tiebreaker.db import DatabaseDep
from tiebreaker.errors import api_error
from tiebreaker.recorder import record
from tiebreaker.security.sessions import CurrentUser

router = APIRouter(prefix="/api/v1")

_OPEN = (
    "SELECT d.id, d.version, d.first_id, d.second_id FROM duplicates d"
    " JOIN plays a ON a.id = d.first_id AND a.deleted_at IS NULL"
    " JOIN plays b ON b.id = d.second_id AND b.deleted_at IS NULL"
    " WHERE d.state = 'open' ORDER BY d.created_at DESC, d.id DESC"
)


class Choice(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version: int
    # ``both``, or the id of the play that stays.
    keep: Literal["both"] | str
    # The version of the play that goes to the bin.
    other_version: int | None = None


def _pair(connection: sqlite3.Connection, row: sqlite3.Row) -> dict[str, Any]:
    plays = [
        shown(connection, play_id) | {"recorded_by": twice.recorded_by(connection, play_id)}
        for play_id in (row["first_id"], row["second_id"])
    ]
    return {"id": row["id"], "version": row["version"], "plays": plays}


@router.get("/duplicates")
def list_pairs(user: CurrentUser, database: DatabaseDep) -> dict[str, Any]:
    with database.read() as connection:
        return {"pairs": [_pair(connection, row) for row in connection.execute(_OPEN).fetchall()]}


@router.post("/duplicates/{flag_id}")
def choose(
    flag_id: str,
    body: Choice,
    user: CurrentUser,
    database: DatabaseDep,
    clock: ClockDep,
) -> dict[str, Any]:
    now = clock.now()
    with database.write() as connection:
        if not connection.execute("SELECT 1 FROM duplicates WHERE id = ?", (flag_id,)).fetchone():
            raise api_error(404, "not_found", "There is no such pair")
        before = twice.form(connection, flag_id)
        stale = api_error(409, "stale_version", "Someone else changed this first")
        if before["version"] != body.version or before["state"] != "open":
            raise stale
        pair = (before["first_id"], before["second_id"])
        if body.keep != "both":
            if body.keep not in pair:
                raise api_error(422, "unknown_id", "Something named there does not exist")
            kept_id, other_id = (body.keep, pair[1] if body.keep == pair[0] else pair[0])
            other = store.play(connection, other_id)
            held = store.play(connection, kept_id)
            if held["deleted_at"] is not None or other["deleted_at"] is not None:
                raise stale
            if other["version"] != body.other_version:
                raise stale
            bin_play(connection, user.id, now, other)
        connection.execute(
            "UPDATE duplicates SET state = ?, version = version + 1, updated_at = ? WHERE id = ?",
            ("both" if body.keep == "both" else "one", format_time(now), flag_id),
        )
        after = twice.form(connection, flag_id)
        record(
            connection,
            actor_id=user.id,
            at=now,
            entity_type="duplicate",
            entity_id=flag_id,
            version=after["version"],
            action="update",
            before=before,
            after=after,
        )
    return {"pair": after}
