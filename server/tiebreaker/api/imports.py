"""Import a BG Stats export: a preview that changes nothing, then the person's choice.

The file's text travels in the body both times, so the server keeps no half-finished upload.
Logs and replies to a failure hold no name, uuid or text from it.
"""

import json
import logging
from collections import Counter
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import asdict
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from tiebreaker.bgstats.plan import Plan, plan
from tiebreaker.bgstats.read import BadExport, Export, read
from tiebreaker.bgstats.words import Words
from tiebreaker.bgstats.write import Refused, write
from tiebreaker.clock import ClockDep
from tiebreaker.db import DatabaseDep
from tiebreaker.errors import api_error
from tiebreaker.security.sessions import CurrentUser

router = APIRouter(prefix="/api/v1")
logger = logging.getLogger("tiebreaker")

MAX_CHARACTERS = 16 * 1024 * 1024
_Text = Annotated[str, StringConstraints(max_length=MAX_CHARACTERS)]
_Short = Annotated[str, StringConstraints(max_length=100)]
_MESSAGES = {
    "not_bgstats": "That is not a BG Stats export",
    "repeated_uuid": "That file names one thing twice",
    "repeated_id": "That file gives two things one number",
    "bad_login": "That player cannot be paired with that login",
    "bad_selection": "One of the chosen changes cannot be applied",
}


class Body(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Preview(Body):
    text: _Text


class Approved(Body):
    kind: Literal["game", "player", "place", "play"]
    uuid: _Short


class Import(Body):
    text: _Text
    digest: _Short
    logins: dict[_Short, _Short] = Field(default_factory=dict, max_length=100)
    changes: list[Approved] = Field(default_factory=list, max_length=100_000)


def _read(text: str) -> Export:
    try:
        return read(text)
    except BadExport as error:
        raise api_error(422, error.code, _MESSAGES[error.code]) from None


@contextmanager
def _guarded(what: Literal["preview", "import"]) -> Iterator[None]:
    """Whatever goes wrong, the reply and the log hold nothing from the file."""
    try:
        yield
    except Refused as error:
        raise api_error(422, error.code, _MESSAGES[error.code]) from None
    except Exception as error:
        if getattr(error, "status_code", None) is not None:
            raise
        # The type only: a message or a traceback could hold something from the file.
        logger.error("The %s failed: %s", what, type(error).__name__)
        raise api_error(500, f"{what}_failed", f"The {what} failed. Nothing was changed") from None


def _players(database: DatabaseDep, export: Export, found: Plan) -> list[dict[str, Any]]:
    plays = Counter(
        player
        for play in export.plays
        for player in {entry.player for entry in play.entries if entry.player}
    )
    with database.read() as connection:
        paired = dict(
            connection.execute(
                "SELECT id, user_id FROM players WHERE user_id IS NOT NULL"
            ).fetchall()
        )
    return [
        {
            "uuid": player.uuid,
            "name": player.name,
            "is_anonymous": player.is_anonymous,
            "plays": plays[player.uuid],
            "is_exporter": player.uuid == export.me,
            "user_id": paired.get(found.items[("player", player.uuid)].entity_id),
        }
        for player in export.players
    ]


@router.post("/imports/preview")
def preview(body: Preview, user: CurrentUser, database: DatabaseDep) -> dict[str, Any]:
    with _guarded("preview"):
        export = _read(body.text)
        with database.read() as connection:
            found = plan(connection, export)
            words = Words(connection, export, found)
        return {
            "digest": found.digest,
            "app_version": export.app_version,
            "exported_at": export.exported_at,
            "counts": found.counts(),
            "players": _players(database, export, found),
            "changed": [
                {
                    "kind": change.kind,
                    "uuid": change.uuid,
                    "label": words.label(change.kind, change.uuid),
                    "fields": change.fields,
                    "shown": words.shown(change),
                    "edited_here": change.edited_here,
                }
                for change in found.changed
            ],
            "likely_duplicates": found.likely_duplicates,
            "long_durations": found.long_durations,
            "unknown_players": found.unknown_players,
            "without_winner": found.without_winner,
            "ignored": found.ignored,
            "odd": [asdict(odd) | {"label": words.label(odd.kind, odd.uuid)} for odd in found.odd],
            "left_out": found.left_out,
            "deleted_objects": found.deleted_objects,
        }


@router.post("/imports", status_code=201)
def import_export(
    body: Import,
    response: Response,
    user: CurrentUser,
    database: DatabaseDep,
    clock: ClockDep,
) -> dict[str, Any]:
    with _guarded("import"):
        # Read before the write lock is taken; the plan is made again inside it.
        export = _read(body.text)
        with database.write() as connection:
            found = plan(connection, export)
            if found.digest != body.digest:
                raise api_error(
                    409, "preview_changed", "Something changed since the preview. Look again"
                )
            result = write(
                connection,
                export,
                found,
                actor_id=user.id,
                now=clock.now(),
                logins=body.logins,
                changes=[(item.kind, item.uuid) for item in body.changes],
            )
    if result.import_id is None:
        response.status_code = 200
    else:
        logger.info(
            "Import %s: added %s, changed %s",
            result.import_id,
            dict(result.added),
            dict(result.changed),
        )
    return {"import_id": result.import_id, "added": result.added, "changed": result.changed}


@router.get("/imports")
def list_imports(user: CurrentUser, database: DatabaseDep) -> list[dict[str, Any]]:
    with database.read() as connection:
        rows = connection.execute(
            "SELECT id, at, user_id, source, source_version, counts FROM imports"
            " ORDER BY at DESC, rowid DESC"
        ).fetchall()
    return [
        {
            "id": row["id"],
            "at": row["at"],
            "user_id": row["user_id"],
            "source": row["source"],
            "source_version": row["source_version"],
            "counts": json.loads(row["counts"]),
        }
        for row in rows
    ]
