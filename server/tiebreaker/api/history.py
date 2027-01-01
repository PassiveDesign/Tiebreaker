"""The history, filtered and in pages."""

from typing import Annotated, Any

from fastapi import APIRouter, Query

from tiebreaker import listing
from tiebreaker.db import DatabaseDep
from tiebreaker.security.sessions import CurrentUser

router = APIRouter(prefix="/api/v1")

Id = Annotated[str | None, Query(max_length=100)]


@router.get("/history")
def history(
    user: CurrentUser,
    database: DatabaseDep,
    offset: Annotated[int, Query(ge=0, le=1_000_000_000)] = 0,
    limit: Annotated[int, Query(ge=1, le=200)] = 100,
    q: Annotated[str, Query(max_length=100)] = "",
    game_id: Id = None,
    player_id: Id = None,
    place_id: Id = None,
    year: Annotated[str | None, Query(pattern="^[0-9]{4}$")] = None,
    expansion_id: Id = None,
) -> dict[str, Any]:
    if len(q.split()) > listing.MAX_WORDS:
        q = " ".join(q.split()[: listing.MAX_WORDS])
    # An empty choice in a form means no filter.
    filters = listing.Filters(
        q=q,
        game_id=game_id or None,
        player_id=player_id or None,
        place_id=place_id or None,
        year=year,
        expansion_id=expansion_id or None,
    )
    with database.read() as connection:
        return listing.history(connection, filters, offset, limit)
