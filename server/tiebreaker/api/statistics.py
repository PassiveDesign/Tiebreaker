"""Statistics per game, per person and between two people."""

import sqlite3
from typing import Annotated, Any

from fastapi import APIRouter, Query

from tiebreaker import statistics
from tiebreaker.db import DatabaseDep
from tiebreaker.errors import api_error
from tiebreaker.security.sessions import CurrentUser

router = APIRouter(prefix="/api/v1")

Year = Annotated[str | None, Query(pattern="^[0-9]{4}$")]
Id = Annotated[str | None, Query(max_length=100)]
Person = Annotated[str, Query(max_length=100)]


def _found(connection: sqlite3.Connection, table: str, entity_id: str) -> sqlite3.Row:
    also = " AND is_anonymous = 0" if table == "players" else ""
    row: sqlite3.Row | None = connection.execute(
        f"SELECT * FROM {table} WHERE id = ? AND deleted_at IS NULL{also}",  # noqa: S608
        (entity_id,),
    ).fetchone()
    if row is None:
        raise api_error(404, "not_found", "There is nothing like that")
    return row


@router.get("/statistics")
def overview(
    user: CurrentUser, database: DatabaseDep, year: Year = None, place_id: Id = None
) -> dict[str, Any]:
    with database.read() as connection:
        return statistics.overview(connection, year, place_id)


@router.get("/statistics/games/{game_id}")
def game(
    game_id: str,
    user: CurrentUser,
    database: DatabaseDep,
    year: Year = None,
    place_id: Id = None,
) -> dict[str, Any]:
    with database.read() as connection:
        found = _found(connection, "games", game_id)
        return statistics.game(connection, found, year, place_id)


@router.get("/statistics/people/{player_id}")
def person(
    player_id: str,
    user: CurrentUser,
    database: DatabaseDep,
    year: Year = None,
    place_id: Id = None,
) -> dict[str, Any]:
    with database.read() as connection:
        found = _found(connection, "players", player_id)
        return statistics.person(connection, found, year, place_id)


@router.get("/statistics/head-to-head")
def head_to_head(
    user: CurrentUser,
    database: DatabaseDep,
    a: Person,
    b: Person,
    year: Year = None,
    place_id: Id = None,
    game_id: Id = None,
) -> dict[str, Any]:
    if a == b:
        raise api_error(422, "same_person", "Choose two different people")
    with database.read() as connection:
        return statistics.head_to_head(
            connection,
            _found(connection, "players", a),
            _found(connection, "players", b),
            year,
            place_id,
            game_id,
        )
