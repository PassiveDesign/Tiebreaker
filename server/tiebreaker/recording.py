"""Recording a new play: what a phone may send, and what is stored of it."""

import json
import sqlite3
from collections import Counter
from collections.abc import Iterable, Mapping
from datetime import date, datetime, timedelta, tzinfo
from typing import Annotated, Any
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StringConstraints

from tiebreaker import layout, scores, store, twice
from tiebreaker.clock import format_time
from tiebreaker.errors import api_error
from tiebreaker.ids import canonical_id
from tiebreaker.recorder import record
from tiebreaker.rules import GameRule, Seat, suggest_winners

MAX_CELLS = 2000
# An older time than this is a phone that has no idea.
_EARLIEST_YEAR = 2000

Id = Annotated[str, StringConstraints(max_length=100)]
Word = Annotated[str, StringConstraints(strip_whitespace=True, max_length=100)]
Address = Annotated[str, StringConstraints(pattern=r"^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$")]
Cells = Annotated[
    dict[Address, Annotated[str, StringConstraints(max_length=scores.MAX_LENGTH)]],
    Field(max_length=MAX_CELLS),
]
Repeats = Annotated[
    dict[
        Annotated[str, StringConstraints(pattern=r"^\d{1,3}(\.\d{1,3}\.\d{1,3})?$")],
        Annotated[int, Field(ge=1, le=layout.MAX_REPEATS)],
    ],
    Field(max_length=MAX_CELLS),
]


class Body(BaseModel):
    model_config = ConfigDict(extra="forbid")


class NewSeat(Body):
    player_id: Id
    score_text: Annotated[str, StringConstraints(max_length=scores.MAX_LENGTH)] | None = None
    # Whether any seat sends this key decides who chooses the winners.
    winner: bool = False
    team: Word | None = None
    role: Word | None = None
    start_player: bool = False
    new_to_game: bool = False
    cells: Cells | None = None


class NewPlay(Body):
    id: UUID | None = None
    game_id: Id
    place_id: Id | None = None
    played_on: date
    duration_minutes: Annotated[int, Field(ge=1, le=1_000_000)] | None = None
    comments: Annotated[str, StringConstraints(max_length=10_000)] | None = None
    expansions: list[Id] = Field(default_factory=list, max_length=100)
    winner_note: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)] | None = (
        None
    )
    players: list[NewSeat] = Field(min_length=1, max_length=100)
    sheet_version_id: Id | None = None
    sheet_repeats: Repeats | None = None
    # When scoring began and when the play was saved, by the phone's clock.
    started_at: AwareDatetime | None = None
    entered_at: AwareDatetime | None = None


def live(connection: sqlite3.Connection, table: str, entity_id: str) -> sqlite3.Row:
    row: sqlite3.Row | None = connection.execute(
        f"SELECT * FROM {table} WHERE id = ? AND deleted_at IS NULL",  # noqa: S608
        (entity_id,),
    ).fetchone()
    if row is None:
        raise api_error(422, "unknown_id", "Something named there does not exist")
    return row


def kept(connection: sqlite3.Connection, table: str, entity_id: str) -> str:
    """The record itself, or the one it was joined into since the phone chose it."""
    query = f"SELECT merged_into FROM {table} WHERE id = ?"  # noqa: S608
    while (row := connection.execute(query, (entity_id,)).fetchone()) and row[0] is not None:
        entity_id = row[0]
    return entity_id


def suggestion(game: sqlite3.Row, seats: list[tuple[float | None, str | None]]) -> list[int] | None:
    rule = GameRule(
        cooperative=bool(game["cooperative"]),
        highest_wins=bool(game["highest_wins"]),
        no_points=bool(game["no_points"]),
    )
    return suggest_winners(rule, [Seat(total, team) for total, team in seats])


def sits_twice(connection: sqlite3.Connection, players: Iterable[str | None]) -> Counter[str]:
    """How often each named person sits in the play, for those who sit more than once."""
    counted = Counter(player for player in players if player is not None)
    nameless = {
        row[0] for row in connection.execute("SELECT id FROM players WHERE is_anonymous = 1")
    }
    return Counter({player: n for player, n in counted.items() if n > 1 and player not in nameless})


def filled(cells: Mapping[str, str] | None) -> dict[str, str]:
    """The cells that hold something, each as a score is kept."""
    found = {address: scores.parse(text).text for address, text in (cells or {}).items()}
    return {address: text for address, text in found.items() if text is not None}


def score_of(found: Mapping[str, Any], cells: Mapping[str, str]) -> scores.Score:
    """The score a seat's cells make: their sum, or none."""
    total = layout.seat_total(found, cells)
    if total is None:
        return scores.Score(None, None)
    text = str(int(total)) if total.is_integer() else str(total)
    return scores.Score(text, total)


def check_cells(
    found: Mapping[str, Any] | None,
    cells: Iterable[Mapping[str, str]],
    repeats: Mapping[str, int],
) -> None:
    """Every cell must have a place in the sheet."""
    cells = list(cells)
    if found is None:
        if any(cells) or repeats:
            raise api_error(422, "bad_cell", "This play has no sheet")
        return
    if sum(len(seat) for seat in cells) > MAX_CELLS:
        raise api_error(422, "bad_cell", "That is too much for one sheet")
    if not all(layout.has_cell(found, address) for seat in cells for address in seat):
        raise api_error(422, "bad_cell", "The sheet has no such line")


def _sheet_of(connection: sqlite3.Connection, version_id: str, game_id: str) -> Mapping[str, Any]:
    row = connection.execute(
        "SELECT s.game_id, v.layout FROM sheet_versions v JOIN sheets s ON s.id = v.sheet_id"
        " WHERE v.id = ?",
        (version_id,),
    ).fetchone()
    if row is None:
        raise api_error(422, "unknown_id", "Something named there does not exist")
    if kept(connection, "games", row["game_id"]) != game_id:
        raise api_error(422, "other_game", "That sheet belongs to another game")
    found: Mapping[str, Any] = json.loads(row["layout"])
    return found


def _moment(sent: datetime | None, offset: timedelta) -> datetime | None:
    """A time of the phone, corrected for its clock."""
    if sent is None or not _EARLIEST_YEAR <= sent.year < 9000:
        return None
    return sent + offset


def create_play(
    connection: sqlite3.Connection,
    user_id: str,
    now: datetime,
    zone: tzinfo,
    play_id: str,
    body: NewPlay,
    offset: timedelta,
) -> tuple[bool, store.Form, list[int] | None]:
    """Store a new play, inside the caller's transaction.

    Whether it was added (an id already here is not), the play, and who the scores say won.
    ``offset`` is what the phone's clock is behind the server's.
    """
    # The id is made where the play is scored, so sending it twice adds it once.
    if connection.execute("SELECT 1 FROM plays WHERE id = ?", (play_id,)).fetchone():
        stored = store.play(connection, play_id)
        game = connection.execute(
            "SELECT * FROM games WHERE id = ?", (stored["game_id"],)
        ).fetchone()
        seats = [(seat["score_total"], seat["team"]) for seat in stored["players"]]
        return False, stored, suggestion(game, seats)
    # Removed for good: the same id is not a new play.
    if connection.execute(
        "SELECT 1 FROM history WHERE entity_type = 'play' AND entity_id = ?", (play_id,)
    ).fetchone():
        raise api_error(410, "gone", "That play was deleted")

    # A game may be joined away while it is still being scored. It is saved all the same,
    # against the record kept: refusing it would leave the phone no way to save it.
    game_id = kept(connection, "games", body.game_id)
    game = live(connection, "games", game_id)
    place_id = body.place_id
    if place_id is not None:
        place_id = kept(connection, "places", place_id)
        live(connection, "places", place_id)
    player_ids = [kept(connection, "players", seat.player_id) for seat in body.players]
    for player_id in player_ids:
        live(connection, "players", player_id)
    # Judged as sent: a repeat that only a join made is kept, and can be corrected.
    if sits_twice(connection, (seat.player_id for seat in body.players)):
        raise api_error(422, "repeated_player", "Somebody is in this play twice")
    if len(set(body.expansions)) != len(body.expansions) or body.game_id in body.expansions:
        raise api_error(422, "bad_expansion", "An expansion is listed twice, or is the game")
    # After a join two of them may be one, or one of them the game itself.
    expansions = list(dict.fromkeys(kept(connection, "games", e) for e in body.expansions))
    expansions = [expansion for expansion in expansions if expansion != game_id]
    for expansion in expansions:
        live(connection, "games", expansion)

    version_id = body.sheet_version_id
    sheet = None if version_id is None else _sheet_of(connection, version_id, game_id)
    repeats = {key: number for key, number in (body.sheet_repeats or {}).items() if number > 1}
    cells = [filled(seat.cells) for seat in body.players]
    check_cells(sheet, cells, repeats)
    # A seat with cells has the score they make; what it sent as a score is not used.
    parsed = [
        score_of(sheet, mine) if sheet is not None and mine else scores.parse(seat.score_text)
        for seat, mine in zip(body.players, cells, strict=True)
    ]
    teams = [seat.team or None for seat in body.players]
    suggested = suggestion(game, [(s.total, team) for s, team in zip(parsed, teams, strict=True)])
    chosen_by_person = any("winner" in seat.model_fields_set for seat in body.players)
    if chosen_by_person:
        winners = [position for position, seat in enumerate(body.players) if seat.winner]
    else:
        winners = suggested or []

    typed = _moment(body.entered_at, offset)
    entered = now if typed is None else min(typed, now)
    started = _moment(body.started_at, offset)
    if typed is None or (started is not None and started > entered):
        started = None
    store.add_play(
        connection,
        play_id,
        {
            "game_id": game_id,
            "place_id": place_id,
            "sheet_version_id": version_id,
            "sheet_repeats": json.dumps(repeats, sort_keys=True) if repeats else None,
            "played_on": body.played_on.isoformat(),
            "entered_at": entered.astimezone(zone).strftime("%Y-%m-%d %H:%M:%S"),
            "started_at": None if started is None else format_time(started),
            "finished_at": None if started is None else format_time(entered),
            "duration_minutes": body.duration_minutes,
            "comments": body.comments or None,
            "winner_note": body.winner_note or None,
            "manual_winner": chosen_by_person and set(winners) != set(suggested or []),
            "uses_teams": any(teams),
        },
        format_time(now),
    )
    for position, (seat, score, team) in enumerate(zip(body.players, parsed, teams, strict=True)):
        seat_id = canonical_id(None)
        store.add_seat(
            connection,
            seat_id,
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
        add_cells(connection, play_id, seat_id, cells[position])
    for expansion in expansions:
        store.add_expansion(connection, play_id, expansion, None)
    stored = store.play(connection, play_id)
    record(
        connection,
        actor_id=user_id,
        at=now,
        entity_type="play",
        entity_id=play_id,
        version=1,
        action="create",
        before=None,
        after=stored,
    )
    twice.flag(connection, user_id, now, stored)
    return True, stored, suggested


def add_cells(
    connection: sqlite3.Connection, play_id: str, seat_id: str, cells: Mapping[str, str]
) -> None:
    for address, text in cells.items():
        store.add_cell(
            connection,
            canonical_id(None),
            play_id,
            {
                "play_player_id": seat_id,
                "source_key": None,
                "cell": address,
                "value_text": text,
                "value_total": scores.parse(text).total,
            },
        )
