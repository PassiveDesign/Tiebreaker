"""Plays: the newest first, one of them, and recording a finished one."""

import base64
import binascii
import json
import sqlite3
from datetime import date
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from tiebreaker import listing, scores, store
from tiebreaker.clock import ClockDep, format_time
from tiebreaker.config import zone
from tiebreaker.db import DatabaseDep
from tiebreaker.errors import api_error
from tiebreaker.ids import canonical_id
from tiebreaker.recorder import record
from tiebreaker.rules import GameRule, Seat, suggest_winners
from tiebreaker.security.sessions import CurrentUser

router = APIRouter(prefix="/api/v1")

# Days in order; within a day the time of entry, as the day's own time may be a placeholder.
_WITHIN_DAY = "COALESCE(entered_at, played_at, '')"

_Id = Annotated[str, StringConstraints(max_length=100)]
_Word = Annotated[str, StringConstraints(strip_whitespace=True, max_length=100)]


class Body(BaseModel):
    model_config = ConfigDict(extra="forbid")


class NewSeat(Body):
    player_id: _Id
    score_text: Annotated[str, StringConstraints(max_length=scores.MAX_LENGTH)] | None = None
    # Whether any seat sends this key decides who chooses the winners.
    winner: bool = False
    team: _Word | None = None
    role: _Word | None = None
    start_player: bool = False
    new_to_game: bool = False


class NewPlay(Body):
    id: UUID | None = None
    game_id: _Id
    place_id: _Id | None = None
    played_on: date
    duration_minutes: Annotated[int, Field(ge=1, le=1_000_000)] | None = None
    comments: Annotated[str, StringConstraints(max_length=10_000)] | None = None
    expansions: list[_Id] = Field(default_factory=list, max_length=100)
    winner_note: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)] | None = (
        None
    )
    players: list[NewSeat] = Field(min_length=1, max_length=100)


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


def _live(connection: sqlite3.Connection, table: str, entity_id: str) -> sqlite3.Row:
    row: sqlite3.Row | None = connection.execute(
        f"SELECT * FROM {table} WHERE id = ? AND deleted_at IS NULL",  # noqa: S608
        (entity_id,),
    ).fetchone()
    if row is None:
        raise api_error(422, "unknown_id", "Something named there does not exist")
    return row


def _suggestion(
    game: sqlite3.Row, seats: list[tuple[float | None, str | None]]
) -> list[int] | None:
    rule = GameRule(
        cooperative=bool(game["cooperative"]),
        highest_wins=bool(game["highest_wins"]),
        no_points=bool(game["no_points"]),
    )
    return suggest_winners(rule, [Seat(total, team) for total, team in seats])


def shown(connection: sqlite3.Connection, play_id: str) -> dict[str, Any]:
    """One play with the names of what it mentions."""
    if connection.execute("SELECT 1 FROM plays WHERE id = ?", (play_id,)).fetchone() is None:
        raise api_error(404, "not_found", "There is no such play")
    play = store.play(connection, play_id)
    return {"play": play, "names": listing.names_of(connection, play)}


@router.get("/plays/{play_id}")
def get_play(play_id: str, user: CurrentUser, database: DatabaseDep) -> dict[str, Any]:
    with database.read() as connection:
        return shown(connection, play_id)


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
    parsed = [scores.parse(seat.score_text) for seat in body.players]
    teams = [seat.team or None for seat in body.players]
    totals = [(score.total, team) for score, team in zip(parsed, teams, strict=True)]
    with database.write() as connection:
        # The id is made where the play is scored, so sending it twice adds it once.
        if connection.execute("SELECT 1 FROM plays WHERE id = ?", (play_id,)).fetchone():
            stored = store.play(connection, play_id)
            game = connection.execute(
                "SELECT * FROM games WHERE id = ?", (stored["game_id"],)
            ).fetchone()
            response.status_code = 200
            seats = [(seat["score_total"], seat["team"]) for seat in stored["players"]]
            return {"play": stored, "suggested": _suggestion(game, seats)}

        game = _live(connection, "games", body.game_id)
        if body.place_id is not None:
            _live(connection, "places", body.place_id)
        for seat in body.players:
            _live(connection, "players", seat.player_id)
        if len(set(body.expansions)) != len(body.expansions) or body.game_id in body.expansions:
            raise api_error(422, "bad_expansion", "An expansion is listed twice, or is the game")
        for expansion in body.expansions:
            _live(connection, "games", expansion)

        suggested = _suggestion(game, totals)
        chosen_by_person = any("winner" in seat.model_fields_set for seat in body.players)
        if chosen_by_person:
            winners = [position for position, seat in enumerate(body.players) if seat.winner]
        else:
            winners = suggested or []
        entered = now.astimezone(zone(request.app.state.settings.time_zone))
        store.add_play(
            connection,
            play_id,
            {
                "game_id": body.game_id,
                "place_id": body.place_id,
                "played_on": body.played_on.isoformat(),
                "entered_at": entered.strftime("%Y-%m-%d %H:%M:%S"),
                "duration_minutes": body.duration_minutes,
                "comments": body.comments or None,
                "winner_note": body.winner_note or None,
                "manual_winner": chosen_by_person and set(winners) != set(suggested or []),
                "uses_teams": any(teams),
            },
            format_time(now),
        )
        for position, (seat, score, team) in enumerate(
            zip(body.players, parsed, teams, strict=True)
        ):
            store.add_seat(
                connection,
                canonical_id(None),
                play_id,
                {
                    "position": position,
                    "player_id": seat.player_id,
                    "score_text": score.text,
                    "score_total": score.total,
                    "winner": position in winners,
                    "team": team,
                    "role": seat.role or None,
                    "start_player": seat.start_player,
                    "new_to_game": seat.new_to_game,
                },
            )
        for expansion in body.expansions:
            store.add_expansion(connection, play_id, expansion, None)
        stored = store.play(connection, play_id)
        record(
            connection,
            actor_id=user.id,
            at=now,
            entity_type="play",
            entity_id=play_id,
            version=1,
            action="create",
            before=None,
            after=stored,
        )
    return {"play": stored, "suggested": suggested}
