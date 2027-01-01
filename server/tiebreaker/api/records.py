"""Games, players and places: the lists to choose from, adding, renaming and joining."""

import sqlite3
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Query, Response
from pydantic import BaseModel, ConfigDict, StringConstraints

from tiebreaker import joining, store
from tiebreaker.clock import ClockDep
from tiebreaker.db import DatabaseDep
from tiebreaker.errors import api_error
from tiebreaker.ids import canonical_id
from tiebreaker.recorder import EntityType
from tiebreaker.security.sessions import CurrentUser

router = APIRouter(prefix="/api/v1")

# The live plays of each record: how many, and the latest day.
_PLAYS = {
    "games": "SELECT game_id AS id, COUNT(*) AS plays, MAX(played_on) AS last FROM plays"
    " WHERE deleted_at IS NULL GROUP BY game_id",
    # CROSS JOIN keeps the plays outermost: once for each play and person, then counted.
    "players": "SELECT player_id AS id, COUNT(*) AS plays, MAX(played_on) AS last FROM"
    " (SELECT p.played_on, s.player_id FROM plays p CROSS JOIN play_players s"
    " ON s.play_id = p.id WHERE p.deleted_at IS NULL GROUP BY p.id, s.player_id)"
    " GROUP BY player_id",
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


_Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
_Id = Annotated[str, StringConstraints(max_length=100)]


class Body(BaseModel):
    model_config = ConfigDict(extra="forbid")


class New(Body):
    id: UUID | None = None
    name: _Name


class NewGame(New):
    cooperative: bool = False
    highest_wins: bool = True
    no_points: bool = False
    is_expansion: bool = False


class NewPlayer(New):
    user_id: _Id | None = None


class NewPlace(New):
    pass


class Renamed(Body):
    version: int
    name: _Name | None = None


class ChangedGame(Renamed):
    cooperative: bool | None = None
    highest_wins: bool | None = None
    no_points: bool | None = None


class ChangedPlayer(Renamed):
    # Left out: as it is. ``null``: tied to nobody.
    user_id: _Id | None = None


class Join(Body):
    into: _Id
    version: int
    into_version: int


def _login(connection: sqlite3.Connection, user_id: str, player_id: str) -> None:
    """A login is tied to one player at most."""
    if not connection.execute("SELECT 1 FROM users WHERE id = ?", (user_id,)).fetchone():
        raise api_error(422, "unknown_id", "Something named there does not exist")
    if connection.execute(
        "SELECT 1 FROM players WHERE user_id = ? AND id <> ?", (user_id, player_id)
    ).fetchone():
        raise api_error(409, "login_taken", "That login already has a player")


def add_record(kind: EntityType, body: New, writer: joining.Writer) -> tuple[bool, dict[str, Any]]:
    """Store a new record: whether it was added, and the record."""
    connection = writer.connection
    entity_id = canonical_id(body.id)
    table = store.TABLES[kind]
    # The id may be made on a phone, so sending it twice adds once.
    if connection.execute(f"SELECT 1 FROM {table} WHERE id = ?", (entity_id,)).fetchone():  # noqa: S608
        return False, store.get(connection, kind, entity_id)
    values = body.model_dump(exclude={"id"})
    if kind == "game":
        values["is_base_game"] = not values["is_expansion"]
    if values.get("user_id") is not None:
        _login(connection, values["user_id"], entity_id)
    after = store.add(connection, kind, entity_id, values, writer.stamp)
    writer.record(kind, None, after, "create")
    return True, after


def _edit(
    kind: EntityType, entity_id: str, body: Renamed, writer: joining.Writer
) -> dict[str, Any]:
    connection = writer.connection
    current = joining.live(connection, kind, entity_id)
    sent = body.model_dump(exclude={"version"}, exclude_unset=True)
    if current["version"] != body.version:
        raise api_error(
            409, "stale_version", "Someone else changed this first", current=current, yours=sent
        )
    # ``null`` means something only for a login.
    values = {
        name: value
        for name, value in sent.items()
        if (value is not None or name == "user_id") and current[name] != value
    }
    if values.get("user_id") is not None:
        if current["is_anonymous"]:
            raise api_error(422, "nameless", "A nameless player has no login")
        _login(connection, values["user_id"], entity_id)
    if not values:
        return current
    return writer.change(kind, entity_id, values)[1]


def _register(table: str, new: type[New], changed: type[Renamed]) -> None:
    kind: EntityType = _KINDS[table]  # type: ignore[assignment]

    def add(
        body: new,  # type: ignore[valid-type]
        response: Response,
        user: CurrentUser,
        database: DatabaseDep,
        clock: ClockDep,
    ) -> dict[str, Any]:
        with database.write() as connection:
            writer = joining.Writer(connection, user.id, clock.now())
            added, found = add_record(kind, body, writer)
        if not added:
            response.status_code = 200
        return found

    def edit(
        entity_id: str,
        body: changed,  # type: ignore[valid-type]
        user: CurrentUser,
        database: DatabaseDep,
        clock: ClockDep,
    ) -> dict[str, Any]:
        with database.write() as connection:
            writer = joining.Writer(connection, user.id, clock.now())
            return _edit(kind, entity_id, body, writer)

    def effect(
        entity_id: str,
        user: CurrentUser,
        database: DatabaseDep,
        into: Annotated[str, Query(max_length=100)],
    ) -> dict[str, Any]:
        with database.read() as connection:
            return joining.effect(connection, kind, entity_id, into)

    def join(
        entity_id: str, body: Join, user: CurrentUser, database: DatabaseDep, clock: ClockDep
    ) -> dict[str, Any]:
        with database.write() as connection:
            writer = joining.Writer(connection, user.id, clock.now())
            return joining.join(writer, kind, entity_id, body.into, body.version, body.into_version)

    router.add_api_route(f"/{table}", add, methods=["POST"], status_code=201, name=f"add_{kind}")
    router.add_api_route(f"/{table}/{{entity_id}}", edit, methods=["PATCH"], name=f"edit_{kind}")
    router.add_api_route(
        f"/{table}/{{entity_id}}/join", effect, methods=["GET"], name=f"join_effect_{kind}"
    )
    router.add_api_route(
        f"/{table}/{{entity_id}}/join", join, methods=["POST"], name=f"join_{kind}"
    )


_register("games", NewGame, ChangedGame)
_register("players", NewPlayer, ChangedPlayer)
_register("places", NewPlace, Renamed)
