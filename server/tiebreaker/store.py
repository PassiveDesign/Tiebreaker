"""The SQL for games, players, places, sheets and plays, and their public forms.

A public form is what the feed and the API hand out. Nothing here removes a game, a player, a
place, a sheet or a play: a deleted play is marked, and ``bin`` removes it 30 days later.
"""

import json
import sqlite3
from collections.abc import Mapping, Sequence
from typing import Any

Form = dict[str, Any]

# Table and columns of each kind that has a plain form.
TABLES = {"game": "games", "player": "players", "place": "places"}
GAME_FIELDS = (
    "name",
    "bgg_id",
    "bgg_name",
    "bgg_year",
    "cooperative",
    "highest_wins",
    "no_points",
    "uses_teams",
    "is_base_game",
    "is_expansion",
    "min_players",
    "max_players",
    "min_minutes",
    "max_minutes",
)
FIELDS = {"game": GAME_FIELDS, "player": ("name", "is_anonymous"), "place": ("name",)}
PLAY_FIELDS = (
    "game_id",
    "place_id",
    "sheet_version_id",
    "played_on",
    "played_at",
    "entered_at",
    "duration_minutes",
    "rounds",
    "board",
    "comments",
    "ignored",
    "manual_winner",
    "uses_teams",
    "online",
    "scoring_setting",
    "winner_note",
    "bgg_play_id",
)
SEAT_FIELDS = (
    "position",
    "player_id",
    "name",
    "score_text",
    "score_total",
    "winner",
    "rank",
    "new_to_game",
    "start_player",
    "seat_order",
    "start_position",
    "role",
    "team",
    "team_role",
)
CELL_FIELDS = ("play_player_id", "source_key", "cell", "value_text", "value_total")
_FLAGS = frozenset(
    {
        "cooperative",
        "highest_wins",
        "no_points",
        "uses_teams",
        "is_base_game",
        "is_expansion",
        "is_anonymous",
        "is_usual",
        "ignored",
        "manual_winner",
        "online",
        "winner",
        "new_to_game",
        "start_player",
    }
)
_TOTALS = frozenset({"score_total", "value_total"})


def plain(name: str, value: Any) -> Any:
    """A stored value as it is handed out: flags as booleans, whole totals as whole numbers."""
    if name in _FLAGS and value is not None:
        return bool(value)
    if name in _TOTALS and isinstance(value, float) and value.is_integer():
        return int(value)
    return value


def _form(row: sqlite3.Row) -> Form:
    return {name: plain(name, row[name]) for name in row.keys()}  # noqa: SIM118 - a Row


def _insert(connection: sqlite3.Connection, table: str, values: Mapping[str, Any]) -> None:
    # Table and column names come from this program, never from a request.
    columns = ", ".join(values)
    marks = ", ".join("?" for _ in values)
    connection.execute(
        f"INSERT INTO {table} ({columns}) VALUES ({marks})",  # noqa: S608
        tuple(values.values()),
    )


def _update(
    connection: sqlite3.Connection, table: str, entity_id: str, values: Mapping[str, Any]
) -> None:
    columns = ", ".join(f"{name} = ?" for name in values)
    connection.execute(
        f"UPDATE {table} SET {columns} WHERE id = ?",  # noqa: S608
        (*values.values(), entity_id),
    )


def get(connection: sqlite3.Connection, kind: str, entity_id: str) -> Form:
    """A game, player or place."""
    row = connection.execute(
        f"SELECT * FROM {TABLES[kind]} WHERE id = ?",  # noqa: S608
        (entity_id,),
    ).fetchone()
    return _form(row)


def add(
    connection: sqlite3.Connection,
    kind: str,
    entity_id: str,
    values: Mapping[str, Any],
    stamp: str,
) -> Form:
    _insert(
        connection,
        TABLES[kind],
        {"id": entity_id, **values, "created_at": stamp, "updated_at": stamp},
    )
    return get(connection, kind, entity_id)


def change(
    connection: sqlite3.Connection,
    kind: str,
    entity_id: str,
    values: Mapping[str, Any],
    stamp: str,
) -> tuple[Form, Form]:
    """Write new values and a higher version; the form before and after."""
    before = get(connection, kind, entity_id)
    _update(
        connection,
        TABLES[kind],
        entity_id,
        {**values, "version": before["version"] + 1, "updated_at": stamp},
    )
    return before, get(connection, kind, entity_id)


def sheet(connection: sqlite3.Connection, sheet_id: str) -> Form:
    row = connection.execute("SELECT * FROM sheets WHERE id = ?", (sheet_id,)).fetchone()
    versions = connection.execute(
        "SELECT id, number, layout FROM sheet_versions WHERE sheet_id = ? ORDER BY number",
        (sheet_id,),
    ).fetchall()
    return _form(row) | {
        "versions": [
            {"id": item["id"], "number": item["number"], "layout": json.loads(item["layout"])}
            for item in versions
        ]
    }


def add_sheet(
    connection: sqlite3.Connection,
    *,
    sheet_id: str,
    version_id: str,
    game_id: str,
    name: str,
    is_usual: bool,
    layout: str,
    layout_hash: str,
    stamp: str,
) -> Form:
    _insert(
        connection,
        "sheets",
        {
            "id": sheet_id,
            "game_id": game_id,
            "name": name,
            "is_usual": is_usual,
            "created_at": stamp,
            "updated_at": stamp,
        },
    )
    _insert(
        connection,
        "sheet_versions",
        {
            "id": version_id,
            "sheet_id": sheet_id,
            "number": 1,
            "layout": layout,
            "layout_hash": layout_hash,
            "created_at": stamp,
        },
    )
    return sheet(connection, sheet_id)


def make_usual(connection: sqlite3.Connection, sheet_id: str, stamp: str) -> tuple[Form, Form]:
    before = sheet(connection, sheet_id)
    _update(
        connection,
        "sheets",
        sheet_id,
        {"is_usual": True, "version": before["version"] + 1, "updated_at": stamp},
    )
    return before, sheet(connection, sheet_id)


def add_version(
    connection: sqlite3.Connection,
    sheet_id: str,
    version_id: str,
    layout: str,
    layout_hash: str,
    stamp: str,
) -> None:
    """Another layout of a sheet. The versions before it are never touched."""
    number = connection.execute(
        "SELECT MAX(number) FROM sheet_versions WHERE sheet_id = ?", (sheet_id,)
    ).fetchone()[0]
    _insert(
        connection,
        "sheet_versions",
        {
            "id": version_id,
            "sheet_id": sheet_id,
            "number": number + 1,
            "layout": layout,
            "layout_hash": layout_hash,
            "created_at": stamp,
        },
    )


def change_sheet(
    connection: sqlite3.Connection, sheet_id: str, values: Mapping[str, Any], stamp: str
) -> tuple[Form, Form]:
    """Write new values, if any, and a higher version; the form before and after."""
    before = sheet(connection, sheet_id)
    _update(
        connection,
        "sheets",
        sheet_id,
        {**values, "version": before["version"] + 1, "updated_at": stamp},
    )
    return before, sheet(connection, sheet_id)


def set_usual(connection: sqlite3.Connection, sheet_id: str, stamp: str) -> list[tuple[Form, Form]]:
    """Make this the usual sheet of its game. The other one gives up the mark first, because a
    game has one. Each sheet that changed, before and after.
    """
    others = connection.execute(
        "SELECT o.id FROM sheets s JOIN sheets o ON o.game_id = s.game_id AND o.id <> s.id"
        " WHERE s.id = ? AND o.is_usual = 1 AND o.deleted_at IS NULL",
        (sheet_id,),
    ).fetchall()
    changed = [change_sheet(connection, row[0], {"is_usual": False}, stamp) for row in others]
    return [*changed, make_usual(connection, sheet_id, stamp)]


def sheets_of(connection: sqlite3.Connection, game_id: str) -> list[Form]:
    """The live sheets of a game, the usual one first."""
    rows = connection.execute(
        "SELECT id FROM sheets WHERE game_id = ? AND deleted_at IS NULL"
        " ORDER BY is_usual DESC, fold(name), id",
        (game_id,),
    ).fetchall()
    return [sheet(connection, row[0]) for row in rows]


def find_sheet(
    connection: sqlite3.Connection, game_id: str, layout_hash: str
) -> tuple[str, str] | None:
    """The sheet of a game that has this layout, and the version that has it."""
    row = connection.execute(
        "SELECT s.id, v.id FROM sheets s JOIN sheet_versions v ON v.sheet_id = s.id"
        " WHERE s.game_id = ? AND v.layout_hash = ? AND s.deleted_at IS NULL"
        " ORDER BY v.number DESC LIMIT 1",
        (game_id, layout_hash),
    ).fetchone()
    return (row[0], row[1]) if row else None


def play(connection: sqlite3.Connection, play_id: str) -> Form:
    form = _form(connection.execute("SELECT * FROM plays WHERE id = ?", (play_id,)).fetchone())
    repeats = form["sheet_repeats"]
    form["sheet_repeats"] = None if repeats is None else json.loads(repeats)
    seats = connection.execute(
        "SELECT id, position, player_id, name_on_play AS name, score_text, score_total, winner,"
        " rank, new_to_game, start_player, seat_order, start_position, role, team, team_role"
        " FROM play_players WHERE play_id = ? ORDER BY position",
        (play_id,),
    ).fetchall()
    expansions = connection.execute(
        "SELECT game_id, bgg_play_id FROM play_expansions WHERE play_id = ? ORDER BY game_id",
        (play_id,),
    ).fetchall()
    cells = connection.execute(
        "SELECT play_player_id, source_key, cell, value_text, value_total"
        " FROM score_entries WHERE play_id = ? ORDER BY cell, play_player_id, source_key",
        (play_id,),
    ).fetchall()
    return form | {
        "players": [_form(row) for row in seats],
        "expansions": [_form(row) for row in expansions],
        "cells": [_form(row) for row in cells],
    }


def add_play(
    connection: sqlite3.Connection, play_id: str, values: Mapping[str, Any], stamp: str
) -> None:
    _insert(
        connection, "plays", {"id": play_id, **values, "created_at": stamp, "updated_at": stamp}
    )


def change_play(
    connection: sqlite3.Connection, play_id: str, values: Mapping[str, Any], stamp: str
) -> None:
    """New values and a higher version. The seats, expansions and cells are cleared, to be
    written again.
    """
    _update(connection, "plays", play_id, {**values, "updated_at": stamp})
    connection.execute("UPDATE plays SET version = version + 1 WHERE id = ?", (play_id,))
    connection.execute("DELETE FROM score_entries WHERE play_id = ?", (play_id,))
    connection.execute("DELETE FROM play_players WHERE play_id = ?", (play_id,))
    connection.execute("DELETE FROM play_expansions WHERE play_id = ?", (play_id,))


def add_seat(
    connection: sqlite3.Connection, seat_id: str, play_id: str, seat: Mapping[str, Any]
) -> None:
    values = {("name_on_play" if name == "name" else name): value for name, value in seat.items()}
    _insert(connection, "play_players", {"id": seat_id, "play_id": play_id, **values})


def add_expansion(
    connection: sqlite3.Connection, play_id: str, game_id: str, bgg_play_id: int | None
) -> None:
    _insert(
        connection,
        "play_expansions",
        {"play_id": play_id, "game_id": game_id, "bgg_play_id": bgg_play_id},
    )


def add_cell(
    connection: sqlite3.Connection, cell_id: str, play_id: str, cell: Mapping[str, Any]
) -> None:
    _insert(connection, "score_entries", {"id": cell_id, "play_id": play_id, **cell})


def keep_original(connection: sqlite3.Connection, play_id: str, original: str) -> None:
    connection.execute(
        "INSERT INTO play_originals (play_id, original) VALUES (?, ?)"
        " ON CONFLICT (play_id) DO UPDATE SET original = excluded.original",
        (play_id, original),
    )


def correct_play(
    connection: sqlite3.Connection,
    play_id: str,
    values: Mapping[str, Any],
    seats: Sequence[tuple[str, bool, Mapping[str, Any]]],
    expansions: list[str],
    stamp: str,
) -> None:
    """Change a play where it stands, with a higher version.

    ``seats`` are (id, is new, values) in their new order. A seat that stays keeps its cells and
    what is not among its values; one that is left out goes, with its cells.
    """
    _update(connection, "plays", play_id, {**values, "updated_at": stamp})
    connection.execute("UPDATE plays SET version = version + 1 WHERE id = ?", (play_id,))
    staying = {seat_id for seat_id, new, _ in seats if not new}
    for (seat_id,) in connection.execute(
        "SELECT id FROM play_players WHERE play_id = ?", (play_id,)
    ).fetchall():
        if seat_id not in staying:
            connection.execute("DELETE FROM score_entries WHERE play_player_id = ?", (seat_id,))
            connection.execute("DELETE FROM play_players WHERE id = ?", (seat_id,))
    # Out of the way first: a position can be taken only once in a play.
    connection.execute(
        "UPDATE play_players SET position = position + 1000 WHERE play_id = ?", (play_id,)
    )
    for position, (seat_id, new, seat) in enumerate(seats):
        if new:
            add_seat(connection, seat_id, play_id, {**seat, "position": position})
        else:
            _update(connection, "play_players", seat_id, {**seat, "position": position})
    kept = {
        row[0]
        for row in connection.execute(
            "SELECT game_id FROM play_expansions WHERE play_id = ?", (play_id,)
        ).fetchall()
    }
    for game_id in kept - set(expansions):
        connection.execute(
            "DELETE FROM play_expansions WHERE play_id = ? AND game_id = ?", (play_id, game_id)
        )
    for game_id in expansions:
        if game_id not in kept:
            add_expansion(connection, play_id, game_id, None)


def mark_play(
    connection: sqlite3.Connection, play_id: str, deleted_at: str | None, stamp: str
) -> None:
    """Into the bin, or out of it again, with a higher version."""
    connection.execute(
        "UPDATE plays SET deleted_at = ?, version = version + 1, updated_at = ? WHERE id = ?",
        (deleted_at, stamp, play_id),
    )
