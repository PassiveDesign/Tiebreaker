"""The bin: what was deleted, and bringing it back."""

from typing import Any

from fastapi import APIRouter

from tiebreaker import bin as deleted_plays
from tiebreaker import store
from tiebreaker.clock import ClockDep, format_time
from tiebreaker.db import DatabaseDep
from tiebreaker.errors import api_error
from tiebreaker.recorder import record
from tiebreaker.security.sessions import CurrentUser

router = APIRouter(prefix="/api/v1")


@router.get("/bin")
def get_bin(user: CurrentUser, database: DatabaseDep) -> dict[str, Any]:
    with database.read() as connection:
        return {"items": deleted_plays.listing(connection)}


@router.post("/bin/{play_id}/restore")
def restore(
    play_id: str, user: CurrentUser, database: DatabaseDep, clock: ClockDep
) -> dict[str, Any]:
    now = clock.now()
    with database.write() as connection:
        if not connection.execute(
            "SELECT 1 FROM plays WHERE id = ? AND deleted_at IS NOT NULL", (play_id,)
        ).fetchone():
            raise api_error(404, "not_found", "That is not in the bin")
        before = store.play(connection, play_id)
        store.mark_play(connection, play_id, None, format_time(now))
        after = store.play(connection, play_id)
        record(
            connection,
            actor_id=user.id,
            at=now,
            entity_type="play",
            entity_id=play_id,
            version=after["version"],
            action="restore",
            before=before,
            after=after,
        )
    return {"play": after}
