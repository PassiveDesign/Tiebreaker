"""Score sheets: build one, change it and copy it. Every layout it ever had is kept."""

import sqlite3
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, Query, Response
from pydantic import BaseModel, ConfigDict, StringConstraints

from tiebreaker import joining, store
from tiebreaker import layout as layouts
from tiebreaker.api.plays import _kept, _live
from tiebreaker.clock import ClockDep
from tiebreaker.db import DatabaseDep
from tiebreaker.errors import api_error
from tiebreaker.ids import canonical_id
from tiebreaker.security.sessions import CurrentUser

router = APIRouter(prefix="/api/v1")

_Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
_Id = Annotated[str, StringConstraints(max_length=100)]


class Body(BaseModel):
    model_config = ConfigDict(extra="forbid")


class NewSheet(Body):
    id: UUID | None = None
    version_id: UUID | None = None
    game_id: _Id
    name: _Name
    layout: layouts.Layout
    is_usual: bool = False


class ChangedSheet(Body):
    version: int
    name: _Name | None = None
    # The mark is taken away by giving it to another sheet.
    is_usual: Literal[True] | None = None
    layout: layouts.Layout | None = None


def _found(connection: sqlite3.Connection, sheet_id: str) -> store.Form:
    if not connection.execute(
        "SELECT 1 FROM sheets WHERE id = ? AND deleted_at IS NULL", (sheet_id,)
    ).fetchone():
        raise api_error(404, "not_found", "There is no such sheet")
    return store.sheet(connection, sheet_id)


@router.get("/sheets")
def list_sheets(
    user: CurrentUser, database: DatabaseDep, game_id: Annotated[str, Query(max_length=100)]
) -> dict[str, Any]:
    with database.read() as connection:
        return {"sheets": store.sheets_of(connection, _kept(connection, "games", game_id))}


@router.get("/sheets/{sheet_id}")
def get_sheet(sheet_id: str, user: CurrentUser, database: DatabaseDep) -> dict[str, Any]:
    with database.read() as connection:
        return {"sheet": _found(connection, sheet_id)}


@router.post("/sheets", status_code=201)
def add_sheet(
    body: NewSheet,
    response: Response,
    user: CurrentUser,
    database: DatabaseDep,
    clock: ClockDep,
) -> dict[str, Any]:
    sheet_id = canonical_id(body.id)
    text, digest = layouts.checked(body.layout)
    with database.write() as connection:
        writer = joining.Writer(connection, user.id, clock.now())
        # The id may be made on a phone, so sending it twice adds once.
        if connection.execute("SELECT 1 FROM sheets WHERE id = ?", (sheet_id,)).fetchone():
            response.status_code = 200
            return {"sheet": store.sheet(connection, sheet_id)}
        game_id = _kept(connection, "games", body.game_id)
        _live(connection, "games", game_id)
        version_id = canonical_id(body.version_id)
        if connection.execute(
            "SELECT 1 FROM sheet_versions WHERE id = ?", (version_id,)
        ).fetchone():
            raise api_error(409, "id_taken", "That id is already in use")
        first = not store.sheets_of(connection, game_id)
        after = store.add_sheet(
            connection,
            sheet_id=sheet_id,
            version_id=version_id,
            game_id=game_id,
            name=body.name,
            is_usual=first,
            layout=text,
            layout_hash=digest,
            stamp=writer.stamp,
        )
        writer.record("sheet", None, after, "create")
        if body.is_usual and not first:
            for before, changed in store.set_usual(connection, sheet_id, writer.stamp):
                writer.record("sheet", before, changed)
        return {"sheet": store.sheet(connection, sheet_id)}


@router.patch("/sheets/{sheet_id}")
def change_sheet(
    sheet_id: str,
    body: ChangedSheet,
    user: CurrentUser,
    database: DatabaseDep,
    clock: ClockDep,
) -> dict[str, Any]:
    new = None if body.layout is None else layouts.checked(body.layout)
    with database.write() as connection:
        writer = joining.Writer(connection, user.id, clock.now())
        current = _found(connection, sheet_id)
        if current["version"] != body.version:
            raise api_error(
                409,
                "stale_version",
                "Someone else changed this first",
                current=current,
                yours=body.model_dump(exclude={"version"}, exclude_unset=True),
            )
        values: dict[str, Any] = {}
        if body.name is not None and body.name != current["name"]:
            values["name"] = body.name
        latest = connection.execute(
            "SELECT layout_hash FROM sheet_versions WHERE sheet_id = ?"
            " ORDER BY number DESC LIMIT 1",
            (sheet_id,),
        ).fetchone()[0]
        layout = new if new is not None and new[1] != latest else None
        usual = body.is_usual is True and not current["is_usual"]
        if values or layout is not None:
            if layout is not None:
                store.add_version(connection, sheet_id, canonical_id(None), *layout, writer.stamp)
            _, after = store.change_sheet(connection, sheet_id, values, writer.stamp)
            # ``current`` was read before the new version was added.
            writer.record("sheet", current, after)
        if usual:
            for before, after in store.set_usual(connection, sheet_id, writer.stamp):
                writer.record("sheet", before, after)
        return {"sheet": store.sheet(connection, sheet_id)}
