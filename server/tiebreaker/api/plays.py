"""Plays: the newest first, one of them, and recording, correcting and deleting one."""

import base64
import binascii
import json
import sqlite3
from collections import Counter
from collections.abc import Iterable
from datetime import date, datetime
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query, Request, Response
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


class CorrectedSeat(Body):
    seat_id: _Id | None = None
    player_id: _Id | None
    score_text: Annotated[str, StringConstraints(max_length=scores.MAX_LENGTH)] | None
    winner: bool
    team: _Word | None
    role: _Word | None
    start_player: bool
    new_to_game: bool


class CorrectedPlay(Body):
    """The whole play as it should be, made from ``version``. Nothing left out is guessed."""

    version: int
    game_id: _Id
    place_id: _Id | None
    played_on: date
    duration_minutes: Annotated[int, Field(ge=1, le=1_000_000)] | None
    comments: Annotated[str, StringConstraints(max_length=10_000)] | None
    winner_note: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)] | None
    ignored: bool
    expansions: list[_Id] = Field(max_length=100)
    players: list[CorrectedSeat] = Field(min_length=1, max_length=100)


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


def _kept(connection: sqlite3.Connection, table: str, entity_id: str) -> str:
    """The record itself, or the one it was joined into since the phone chose it."""
    query = f"SELECT merged_into FROM {table} WHERE id = ?"  # noqa: S608
    while (row := connection.execute(query, (entity_id,)).fetchone()) and row[0] is not None:
        entity_id = row[0]
    return entity_id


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


def _twice(connection: sqlite3.Connection, players: Iterable[str | None]) -> Counter[str]:
    """How often each named person sits in the play, for those who sit more than once."""
    counted = Counter(player for player in players if player is not None)
    nameless = {
        row[0] for row in connection.execute("SELECT id FROM players WHERE is_anonymous = 1")
    }
    return Counter({player: n for player, n in counted.items() if n > 1 and player not in nameless})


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
            }
            for seat in body.players
        ],
    }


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
        _live(connection, "games", wanted["game_id"])
    if wanted["place_id"] not in (None, held["place_id"]):
        _live(connection, "places", wanted["place_id"])
    expansions = wanted["expansions"]
    if len(set(expansions)) != len(expansions) or wanted["game_id"] in expansions:
        raise api_error(422, "bad_expansion", "An expansion is listed twice, or is the game")
    for expansion in set(expansions) - set(held["expansions"]):
        _live(connection, "games", expansion)
    for seat in wanted["players"]:
        before = seats.get(seat["seat_id"])
        if before is not None and seat["player_id"] == before["player_id"]:
            continue
        if seat["player_id"] is None:
            raise api_error(422, "unknown_id", "Something named there does not exist")
        _live(connection, "players", seat["player_id"])
    after = _twice(connection, (seat["player_id"] for seat in wanted["players"]))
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
        suggested = _suggestion(
            game,
            [(scores.parse(s["score_text"]).total, s["team"]) for s in wanted["players"]],
        )
        winners = {n for n, seat in enumerate(wanted["players"]) if seat["winner"]}
        values["manual_winner"] = winners != set(suggested or [])
    teams = [(s["seat_id"] or "", s["team"] or "") for s in wanted["players"]]
    if sorted(teams) != sorted((s["seat_id"] or "", s["team"] or "") for s in held["players"]):
        values["uses_teams"] = any(team for _, team in teams)
    rows = []
    for seat in wanted["players"]:
        columns = {name: value for name, value in seat.items() if name != "seat_id"}
        columns["score_total"] = scores.parse(seat["score_text"]).total
        rows.append((seat["seat_id"] or canonical_id(None), seat["seat_id"] is None, columns))
    store.correct_play(connection, play["id"], values, rows, expansions, format_time(now))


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
            raise _stale(connection, play_id, {"version": body.version} | wanted)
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
        store.mark_play(connection, play_id, format_time(now), format_time(now))
        record(
            connection,
            actor_id=user.id,
            at=now,
            entity_type="play",
            entity_id=play_id,
            version=version + 1,
            action="delete",
            before=play,
            after=store.play(connection, play_id),
        )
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
        # Removed for good: the same id is not a new play.
        if connection.execute(
            "SELECT 1 FROM history WHERE entity_type = 'play' AND entity_id = ?", (play_id,)
        ).fetchone():
            raise api_error(410, "gone", "That play was deleted")

        # A game may be joined away while it is still being scored. It is saved all the same,
        # against the record kept: refusing it would leave the phone no way to save it.
        game_id = _kept(connection, "games", body.game_id)
        game = _live(connection, "games", game_id)
        place_id = body.place_id
        if place_id is not None:
            place_id = _kept(connection, "places", place_id)
            _live(connection, "places", place_id)
        player_ids = [_kept(connection, "players", seat.player_id) for seat in body.players]
        for player_id in player_ids:
            _live(connection, "players", player_id)
        # Judged as sent: a repeat that only a join made is kept, and can be corrected.
        if _twice(connection, (seat.player_id for seat in body.players)):
            raise api_error(422, "repeated_player", "Somebody is in this play twice")
        if len(set(body.expansions)) != len(body.expansions) or body.game_id in body.expansions:
            raise api_error(422, "bad_expansion", "An expansion is listed twice, or is the game")
        # After a join two of them may be one, or one of them the game itself.
        expansions = list(dict.fromkeys(_kept(connection, "games", e) for e in body.expansions))
        expansions = [expansion for expansion in expansions if expansion != game_id]
        for expansion in expansions:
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
                "game_id": game_id,
                "place_id": place_id,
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
                    "player_id": player_ids[position],
                    "score_text": score.text,
                    "score_total": score.total,
                    "winner": position in winners,
                    "team": team,
                    "role": seat.role or None,
                    "start_player": seat.start_player,
                    "new_to_game": seat.new_to_game,
                },
            )
        for expansion in expansions:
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
