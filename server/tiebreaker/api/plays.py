"""Plays: the newest first, one of them, and recording, correcting and deleting one."""

import base64
import binascii
import json
import sqlite3
from collections import Counter
from datetime import date, datetime, timedelta
from typing import Annotated, Any

from fastapi import APIRouter, HTTPException, Query, Request, Response
from pydantic import Field, StringConstraints

from tiebreaker import listing, scores, store
from tiebreaker.clock import ClockDep, format_time
from tiebreaker.config import zone
from tiebreaker.db import DatabaseDep
from tiebreaker.errors import api_error
from tiebreaker.ids import canonical_id
from tiebreaker.recorder import record
from tiebreaker.recording import (
    Body,
    Cells,
    Id,
    NewPlay,
    Repeats,
    Word,
    add_cells,
    check_cells,
    create_play,
    filled,
    live,
    score_of,
    sits_twice,
    suggestion,
)
from tiebreaker.security.sessions import CurrentUser

router = APIRouter(prefix="/api/v1")

# Days in order; within a day the time of entry, as the day's own time may be a placeholder.
_WITHIN_DAY = "COALESCE(entered_at, played_at, '')"


class CorrectedSeat(Body):
    seat_id: Id | None = None
    player_id: Id | None
    score_text: Annotated[str, StringConstraints(max_length=scores.MAX_LENGTH)] | None
    winner: bool
    team: Word | None
    role: Word | None
    start_player: bool
    new_to_game: bool
    # Left out: as they are.
    cells: Cells | None = None


class CorrectedPlay(Body):
    """The whole play as it should be, made from ``version``. Nothing left out is guessed."""

    version: int
    game_id: Id
    place_id: Id | None
    played_on: date
    duration_minutes: Annotated[int, Field(ge=1, le=1_000_000)] | None
    comments: Annotated[str, StringConstraints(max_length=10_000)] | None
    winner_note: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)] | None
    ignored: bool
    expansions: list[Id] = Field(max_length=100)
    players: list[CorrectedSeat] = Field(min_length=1, max_length=100)
    sheet_repeats: Repeats | None = None


def _cursor(row: sqlite3.Row) -> str:
    text = json.dumps([row["played_on"], row["within_day"], row["id"]])
    return base64.urlsafe_b64encode(text.encode()).decode()


def _after(cursor: str) -> list[str]:
    try:
        values = json.loads(base64.b64decode(cursor.encode(), altchars=b"-_", validate=True))
    except (ValueError, binascii.Error, RecursionError):
        values = None
    if (
        not isinstance(values, list)
        or len(values) != 3
        or not all(isinstance(value, str) for value in values)
    ):
        raise api_error(422, "bad_cursor", "That is not a place in the list")
    return values


@router.get("/plays")
def list_plays(
    user: CurrentUser,
    database: DatabaseDep,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    before: Annotated[str | None, Query(max_length=1000)] = None,
) -> dict[str, Any]:
    older = ""
    values: list[object] = []
    if before is not None:
        older = f" AND (played_on, {_WITHIN_DAY}, id) < (?, ?, ?)"
        values = [*_after(before)]
    with database.read() as connection:
        rows = connection.execute(
            f"SELECT id, played_on, {_WITHIN_DAY} AS within_day FROM plays"  # noqa: S608
            f" WHERE deleted_at IS NULL{older}"
            f" ORDER BY played_on DESC, {_WITHIN_DAY} DESC, id DESC LIMIT ?",
            (*values, limit + 1),
        ).fetchall()
        plays = [store.play(connection, row["id"]) for row in rows[:limit]]
    return {"plays": plays, "next": _cursor(rows[limit - 1]) if len(rows) > limit else None}


def shown(connection: sqlite3.Connection, play_id: str) -> dict[str, Any]:
    """One play with the names of what it mentions."""
    if connection.execute("SELECT 1 FROM plays WHERE id = ?", (play_id,)).fetchone() is None:
        raise api_error(404, "not_found", "There is no such play")
    play = store.play(connection, play_id)
    return {
        "play": play,
        "names": listing.names_of(connection, play),
        "sheet": _sheet_shown(connection, play),
    }


def _sheet_shown(connection: sqlite3.Connection, play: dict[str, Any]) -> dict[str, Any] | None:
    """The sheet as it was when the play was scored (hard problem 9)."""
    if play["sheet_version_id"] is None:
        return None
    row = connection.execute(
        "SELECT s.id, s.name, v.number, v.layout, v.number ="
        " (SELECT MAX(number) FROM sheet_versions WHERE sheet_id = s.id) AS is_latest"
        " FROM sheet_versions v JOIN sheets s ON s.id = v.sheet_id WHERE v.id = ?",
        (play["sheet_version_id"],),
    ).fetchone()
    bgg_ids = connection.execute(
        "SELECT g.bgg_id FROM play_expansions e JOIN games g ON g.id = e.game_id"
        " WHERE e.play_id = ? AND g.bgg_id IS NOT NULL ORDER BY g.bgg_id",
        (play["id"],),
    ).fetchall()
    return {
        "sheet_id": row["id"],
        "name": row["name"],
        "version_id": play["sheet_version_id"],
        "number": row["number"],
        "is_latest": bool(row["is_latest"]),
        "layout": json.loads(row["layout"]),
        "expansion_bgg_ids": [item[0] for item in bgg_ids],
    }


@router.get("/plays/{play_id}")
def get_play(play_id: str, user: CurrentUser, database: DatabaseDep) -> dict[str, Any]:
    with database.read() as connection:
        return shown(connection, play_id)


def _current(play: dict[str, Any]) -> dict[str, Any]:
    """A stored play in the shape of a correction."""
    return {
        "game_id": play["game_id"],
        "place_id": play["place_id"],
        "played_on": play["played_on"],
        "duration_minutes": play["duration_minutes"],
        "comments": play["comments"],
        "winner_note": play["winner_note"],
        "ignored": play["ignored"],
        "expansions": sorted(item["game_id"] for item in play["expansions"]),
        "sheet_repeats": play["sheet_repeats"] or {},
        "players": [
            {
                "seat_id": seat["id"],
                "player_id": seat["player_id"],
                "score_text": seat["score_text"],
                "winner": seat["winner"],
                "team": seat["team"],
                "role": seat["role"],
                "start_player": seat["start_player"],
                "new_to_game": seat["new_to_game"],
                "cells": {
                    cell["cell"]: cell["value_text"]
                    for cell in play["cells"]
                    if cell["play_player_id"] == seat["id"]
                },
            }
            for seat in play["players"]
        ],
    }


def _wanted(body: CorrectedPlay) -> dict[str, Any]:
    """The correction as it would be stored."""
    return {
        "game_id": body.game_id,
        "place_id": body.place_id,
        "played_on": body.played_on.isoformat(),
        "duration_minutes": body.duration_minutes,
        "comments": body.comments or None,
        "winner_note": body.winner_note or None,
        "ignored": body.ignored,
        "expansions": sorted(body.expansions),
        "sheet_repeats": None
        if "sheet_repeats" not in body.model_fields_set
        else {key: number for key, number in (body.sheet_repeats or {}).items() if number > 1},
        "players": [
            {
                "seat_id": seat.seat_id,
                "player_id": seat.player_id,
                "score_text": scores.parse(seat.score_text).text,
                "winner": seat.winner,
                "team": seat.team or None,
                "role": seat.role or None,
                "start_player": seat.start_player,
                "new_to_game": seat.new_to_game,
                "cells": None if seat.cells is None else filled(seat.cells),
            }
            for seat in body.players
        ],
    }


def _complete(connection: sqlite3.Connection, play: dict[str, Any], wanted: dict[str, Any]) -> None:
    """Fill in what the correction left out, and work out the scores that changed cells make.

    A recorded score is replaced only when that seat's cells changed: a sum as written, or a
    score that differs from its cells, stays.
    """
    held = _current(play)
    seats = {seat["seat_id"]: seat for seat in held["players"]}
    if wanted["sheet_repeats"] is None:
        wanted["sheet_repeats"] = held["sheet_repeats"]
    sheet = _sheet_shown(connection, play)
    found = None if sheet is None else sheet["layout"]
    changed = []
    for seat in wanted["players"]:
        before = seats.get(seat["seat_id"])
        stored = {} if before is None else before["cells"]
        if seat["cells"] is None or seat["cells"] == filled(stored):
            seat["cells"] = stored
        else:
            changed.append(seat)
    new_repeats = wanted["sheet_repeats"] != held["sheet_repeats"]
    check_cells(
        found,
        [seat["cells"] for seat in changed],
        wanted["sheet_repeats"] if new_repeats else {},
    )
    if found is not None:
        for seat in changed:
            seat["score_text"] = score_of(found, seat["cells"]).text


def _stale(
    connection: sqlite3.Connection, play_id: str, yours: dict[str, Any] | None
) -> HTTPException:
    current = shown(connection, play_id)
    conflicts = []
    if yours is not None:
        held = _current(current["play"])
        conflicts = [
            {"field": name, "current": held[name], "yours": yours[name]}
            for name in held
            if held[name] != yours[name]
        ]
    return api_error(
        409,
        "stale_version",
        "Someone else changed this first",
        current=current,
        yours=yours,
        conflicts=conflicts,
    )


def _stored(connection: sqlite3.Connection, play_id: str) -> dict[str, Any]:
    if connection.execute("SELECT 1 FROM plays WHERE id = ?", (play_id,)).fetchone() is None:
        raise api_error(404, "not_found", "There is no such play")
    return store.play(connection, play_id)


def _results(seats: list[dict[str, Any]]) -> list[tuple[str, str | None, str | None, bool]]:
    """What decides who won: whose seat, the score, the team and the mark."""
    return sorted(
        (seat["seat_id"] or "", seat["score_text"], seat["team"], seat["winner"]) for seat in seats
    )


def _correct(
    connection: sqlite3.Connection,
    play: dict[str, Any],
    wanted: dict[str, Any],
    now: datetime,
) -> None:
    held = _current(play)
    seats = {seat["seat_id"]: seat for seat in held["players"]}
    named = [seat["seat_id"] for seat in wanted["players"] if seat["seat_id"] is not None]
    if len(named) != len(set(named)) or not set(named) <= set(seats):
        raise api_error(422, "unknown_id", "Something named there does not exist")
    # What did not change need not be live; what is new must be.
    if wanted["game_id"] != held["game_id"]:
        live(connection, "games", wanted["game_id"])
    if wanted["place_id"] not in (None, held["place_id"]):
        live(connection, "places", wanted["place_id"])
    expansions = wanted["expansions"]
    if len(set(expansions)) != len(expansions) or wanted["game_id"] in expansions:
        raise api_error(422, "bad_expansion", "An expansion is listed twice, or is the game")
    for expansion in set(expansions) - set(held["expansions"]):
        live(connection, "games", expansion)
    for seat in wanted["players"]:
        before = seats.get(seat["seat_id"])
        if before is not None and seat["player_id"] == before["player_id"]:
            continue
        if seat["player_id"] is None:
            raise api_error(422, "unknown_id", "Something named there does not exist")
        live(connection, "players", seat["player_id"])
    after = sits_twice(connection, (seat["player_id"] for seat in wanted["players"]))
    already = Counter(seat["player_id"] for seat in held["players"])
    if any(number > already[player] for player, number in after.items()):
        raise api_error(422, "repeated_player", "Somebody is in this play twice")

    values: dict[str, Any] = {
        name: wanted[name]
        for name in (
            "game_id",
            "place_id",
            "played_on",
            "duration_minutes",
            "comments",
            "winner_note",
            "ignored",
        )
    }
    if wanted["played_on"] != held["played_on"]:
        values["played_at"] = None
    if wanted["game_id"] != held["game_id"] or _results(wanted["players"]) != _results(
        held["players"]
    ):
        game = connection.execute(
            "SELECT * FROM games WHERE id = ?", (wanted["game_id"],)
        ).fetchone()
        suggested = suggestion(
            game,
            [(scores.parse(s["score_text"]).total, s["team"]) for s in wanted["players"]],
        )
        winners = {n for n, seat in enumerate(wanted["players"]) if seat["winner"]}
        values["manual_winner"] = winners != set(suggested or [])
    teams = [(s["seat_id"] or "", s["team"] or "") for s in wanted["players"]]
    if sorted(teams) != sorted((s["seat_id"] or "", s["team"] or "") for s in held["players"]):
        values["uses_teams"] = any(team for _, team in teams)
    if wanted["sheet_repeats"] != held["sheet_repeats"]:
        repeats = wanted["sheet_repeats"]
        values["sheet_repeats"] = json.dumps(repeats, sort_keys=True) if repeats else None
    rows = []
    rewritten = []
    for seat in wanted["players"]:
        columns = {name: value for name, value in seat.items() if name not in ("seat_id", "cells")}
        columns["score_total"] = scores.parse(seat["score_text"]).total
        seat_id = seat["seat_id"] or canonical_id(None)
        rows.append((seat_id, seat["seat_id"] is None, columns))
        before = seats.get(seat["seat_id"])
        if seat["cells"] != ({} if before is None else before["cells"]):
            rewritten.append((seat_id, seat["cells"]))
    store.correct_play(connection, play["id"], values, rows, expansions, format_time(now))
    for seat_id, cells in rewritten:
        connection.execute("DELETE FROM score_entries WHERE play_player_id = ?", (seat_id,))
        add_cells(connection, play["id"], seat_id, cells)


@router.put("/plays/{play_id}")
def correct_play(
    play_id: str,
    body: CorrectedPlay,
    user: CurrentUser,
    database: DatabaseDep,
    clock: ClockDep,
) -> dict[str, Any]:
    now = clock.now()
    wanted = _wanted(body)
    with database.write() as connection:
        play = _stored(connection, play_id)
        if play["version"] != body.version or play["deleted_at"] is not None:
            # Made from an old version: only what it names is its own.
            held = _current(play)
            seats = {seat["seat_id"]: seat for seat in held["players"]}
            for seat in wanted["players"]:
                if seat["cells"] is None:
                    seat["cells"] = seats.get(seat["seat_id"], {}).get("cells", {})
            if wanted["sheet_repeats"] is None:
                wanted["sheet_repeats"] = held["sheet_repeats"]
            raise _stale(connection, play_id, {"version": body.version} | wanted)
        _complete(connection, play, wanted)
        held = _current(play)
        # The order of the expansions says nothing; a new seat has no id yet.
        if wanted != held:
            _correct(connection, play, wanted, now)
            after = store.play(connection, play_id)
            record(
                connection,
                actor_id=user.id,
                at=now,
                entity_type="play",
                entity_id=play_id,
                version=after["version"],
                action="update",
                before=play,
                after=after,
            )
        return shown(connection, play_id)


def bin_play(
    connection: sqlite3.Connection, user_id: str, now: datetime, play: dict[str, Any]
) -> None:
    """Put a live play into the bin."""
    store.mark_play(connection, play["id"], format_time(now), format_time(now))
    record(
        connection,
        actor_id=user_id,
        at=now,
        entity_type="play",
        entity_id=play["id"],
        version=play["version"] + 1,
        action="delete",
        before=play,
        after=store.play(connection, play["id"]),
    )


@router.delete("/plays/{play_id}", status_code=204)
def delete_play(
    play_id: str,
    user: CurrentUser,
    database: DatabaseDep,
    clock: ClockDep,
    version: Annotated[int, Query()],
) -> Response:
    now = clock.now()
    with database.write() as connection:
        play = _stored(connection, play_id)
        if play["version"] != version or play["deleted_at"] is not None:
            raise _stale(connection, play_id, None)
        bin_play(connection, user.id, now, play)
    return Response(status_code=204)


@router.post("/plays", status_code=201)
def add_play(
    body: NewPlay,
    request: Request,
    response: Response,
    user: CurrentUser,
    database: DatabaseDep,
    clock: ClockDep,
) -> dict[str, Any]:
    play_id = canonical_id(body.id)
    now = clock.now()
    with database.write() as connection:
        added, play, suggested = create_play(
            connection,
            user.id,
            now,
            zone(request.app.state.settings.time_zone),
            play_id,
            body,
            timedelta(),
        )
    if not added:
        response.status_code = 200
    return {"play": play, "suggested": suggested}
