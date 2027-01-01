"""The few figures of the front page."""

from typing import Any

from fastapi import APIRouter

from tiebreaker import __version__
from tiebreaker.db import DatabaseDep
from tiebreaker.security.sessions import CurrentUser

router = APIRouter(prefix="/api/v1")


@router.get("/overview")
def overview(user: CurrentUser, database: DatabaseDep) -> dict[str, Any]:
    with database.read() as connection:
        counts = {
            table: connection.execute(
                f"SELECT COUNT(*) FROM {table} WHERE deleted_at IS NULL"  # noqa: S608
            ).fetchone()[0]
            for table in ("plays", "games", "players", "places")
        }
        last = connection.execute(
            "SELECT MAX(played_on) FROM plays WHERE deleted_at IS NULL"
        ).fetchone()[0]
    return {**counts, "last_played_on": last, "version": __version__}
