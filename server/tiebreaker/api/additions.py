"""What phones recorded offline, sent later and safe to send again (hard problem 7).

Each entry is its own transaction: one bad entry never refuses the others, and what was added
before a failure stays added. A play's history row is never removed, so a play sent again is
known even after it was deleted and purged.
"""

import logging
import sqlite3
from datetime import timedelta, tzinfo
from typing import Any
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request
from pydantic import AwareDatetime, Field, ValidationError

from tiebreaker import joining, store
from tiebreaker.api.records import New, NewGame, NewPlace, NewPlayer, add_record
from tiebreaker.clock import ClockDep
from tiebreaker.config import zone
from tiebreaker.db import DatabaseDep
from tiebreaker.errors import api_error
from tiebreaker.ids import canonical_id
from tiebreaker.recording import Body, NewPlay, create_play
from tiebreaker.security.sessions import CurrentUser

router = APIRouter(prefix="/api/v1")

logger = logging.getLogger("tiebreaker")

MAX_ENTRIES = 100
_RECORDS: dict[str, type[New]] = {"game": NewGame, "player": NewPlayer, "place": NewPlace}
_TYPES = frozenset({*_RECORDS, "play"})


class Addition(Body):
    type: str = Field(max_length=32)
    id: UUID
    data: dict[str, Any]  # checked entry by entry


class Additions(Body):
    user_id: UUID  # who queued them
    sent_at: AwareDatetime  # the phone's clock as it sends
    entries: list[Addition] = Field(min_length=1, max_length=MAX_ENTRIES)


def _result(record_id: str, status: str, **extra: Any) -> dict[str, Any]:
    return {
        "id": record_id,
        "status": status,
        "code": None,
        "message": None,
        "errors": [],
        "possible_duplicates": [],
        **extra,
    }


def _named(data: dict[str, Any]) -> set[str]:
    """The ids a play's data names."""
    players = data.get("players")
    expansions = data.get("expansions")
    found = [data.get("game_id"), data.get("place_id")]
    if isinstance(players, list):
        found += [seat.get("player_id") for seat in players if isinstance(seat, dict)]
    if isinstance(expansions, list):
        found += expansions
    return {name.lower() for name in found if isinstance(name, str)}


def _seen(connection: sqlite3.Connection, kind: str, record_id: str) -> bool:
    if kind == "play":
        query = "SELECT 1 FROM history WHERE entity_type = 'play' AND entity_id = ?"
    else:
        query = f"SELECT 1 FROM {store.TABLES[kind]} WHERE id = ?"  # noqa: S608
    return connection.execute(query, (record_id,)).fetchone() is not None


def _record(writer: joining.Writer, kind: str, body: Any) -> None:
    """A game, guest or place. Two phones may each make the player of one login: the second
    is stored as joined into the first, and the plays that name it follow it there.
    """
    if kind == "player" and body.user_id is not None:
        connection = writer.connection
        first = connection.execute(
            "SELECT id FROM players WHERE user_id = ?", (body.user_id,)
        ).fetchone()
        if first is not None:
            entity_id = canonical_id(body.id)
            store.add(connection, "player", entity_id, {"name": body.name}, writer.stamp)
            connection.execute(
                "UPDATE players SET merged_into = ?, deleted_at = ? WHERE id = ?",
                (first["id"], writer.stamp, entity_id),
            )
            writer.record("player", None, store.get(connection, "player", entity_id), "delete")
            return
    add_record(kind, body, writer)  # type: ignore[arg-type]


def _refusal(record_id: str, error: HTTPException | ValidationError) -> dict[str, Any]:
    if isinstance(error, ValidationError):
        errors = [
            {"field": ".".join(str(part) for part in item["loc"]), "message": item["msg"]}
            for item in error.errors()
        ]
        return _result(
            record_id,
            "refused",
            code="invalid",
            message="Some of this is not valid",
            errors=errors,
        )
    detail: Any = error.detail
    return _result(record_id, "refused", code=detail["code"], message=detail["message"])


def _flagged(connection: sqlite3.Connection, play_id: str) -> list[str]:
    rows = connection.execute(
        "SELECT CASE WHEN first_id = ?1 THEN second_id ELSE first_id END FROM duplicates"
        " WHERE first_id = ?1 OR second_id = ?1 ORDER BY 1",
        (play_id,),
    )
    return [row[0] for row in rows]


@router.post("/sync/additions")
def add_queued(
    body: Additions,
    request: Request,
    user: CurrentUser,
    database: DatabaseDep,
    clock: ClockDep,
) -> dict[str, list[dict[str, Any]]]:
    if str(body.user_id) != user.id:
        raise api_error(409, "wrong_person", "Those were added by someone else")
    local: tzinfo = zone(request.app.state.settings.time_zone)
    # What the phone's clock is behind the server's. A clock far out says nothing.
    sent = body.sent_at
    offset = clock.now() - sent if 2000 <= sent.year < 9000 else timedelta()
    results = []
    without: set[str] = set()  # records in this request that did not get through
    for entry in body.entries:
        record_id = str(entry.id)
        if entry.type not in _TYPES:
            results.append(
                _result(
                    record_id,
                    "refused",
                    code="unknown_type",
                    message="This server cannot add that",
                )
            )
            continue
        result = _result(record_id, "added")
        try:
            with database.write() as connection:
                now = clock.now()
                if _seen(connection, entry.type, record_id):
                    result = _result(record_id, "already")
                elif entry.type == "play" and _named(entry.data) & without:
                    result = _result(
                        record_id,
                        "failed",
                        code="waiting_for_record",
                        message="Something it names has not been added yet",
                    )
                else:
                    data = {**entry.data, "id": record_id}
                    if entry.type == "play":
                        play = NewPlay.model_validate(data)
                        create_play(connection, user.id, now, local, record_id, play, offset)
                        result["possible_duplicates"] = _flagged(connection, record_id)
                    else:
                        record = _RECORDS[entry.type].model_validate(data)
                        writer = joining.Writer(connection, user.id, now)
                        _record(writer, entry.type, record)
        except (HTTPException, ValidationError) as error:
            result = _refusal(record_id, error)
        except Exception:
            logger.exception("A queued addition could not be saved")
            result = _result(
                record_id, "failed", code="failed", message="It could not be saved. Try again"
            )
        if result["status"] in ("failed", "refused"):
            without.add(record_id)
        results.append(result)
    return {"results": results}
