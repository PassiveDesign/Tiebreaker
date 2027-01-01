"""Everything as one JSON file, and the plays as CSV.

An export is read from a copy of the database, so that a slow download holds nothing open on
the live one. Only the columns named here go out: no password hash and no session.
"""

# Table and column names are those of this file; no request puts a word into a statement.
# ruff: noqa: S608

import csv
import io
import json
import logging
import re
import secrets
import shutil
import sqlite3
import threading
from collections.abc import Generator
from datetime import datetime
from pathlib import Path
from typing import Any

from tiebreaker import __version__
from tiebreaker.backups import DATABASE, SPARE, words_for_bytes
from tiebreaker.clock import format_time
from tiebreaker.db import copy_database
from tiebreaker.listing import NOBODY, ORDER

logger = logging.getLogger("tiebreaker")

FORMAT = "tiebreaker-export"
AT_ONCE = 2
PREFIX = ".export-"
_RECORD = ("version", "created_at", "updated_at", "deleted_at")
# The tables that go out, each with its columns, and the order of its rows.
TABLES: dict[str, tuple[tuple[str, ...], str]] = {
    "users": (
        ("id", "username", "display_name", "is_admin", "version", "created_at", "updated_at"),
        "created_at, id",
    ),
    "games": (
        (
            "id",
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
            "merged_into",
            *_RECORD,
        ),
        "name, id",
    ),
    "players": (("id", "name", "is_anonymous", "user_id", "merged_into", *_RECORD), "name, id"),
    "places": (("id", "name", "merged_into", *_RECORD), "name, id"),
    "sheets": (("id", "game_id", "name", "is_usual", *_RECORD), "game_id, name, id"),
    "sheet_versions": (
        ("id", "sheet_id", "number", "layout", "layout_hash", "created_at"),
        "sheet_id, number",
    ),
    "plays": (
        (
            "id",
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
            "sheet_repeats",
            "started_at",
            "finished_at",
            *_RECORD,
        ),
        "played_on, id",
    ),
    "duplicates": (
        ("id", "first_id", "second_id", "state", "version", "created_at", "updated_at"),
        "created_at, id",
    ),
    "play_players": (
        (
            "id",
            "play_id",
            "position",
            "player_id",
            "name_on_play",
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
        ),
        "play_id, position",
    ),
    "play_expansions": (("play_id", "game_id", "bgg_play_id"), "play_id, game_id"),
    "score_entries": (
        ("id", "play_id", "play_player_id", "source_key", "cell", "value_text", "value_total"),
        "play_id, cell, id",
    ),
    "play_originals": (("play_id", "original"), "play_id"),
    "imports": (
        ("id", "at", "user_id", "source", "source_version", "file_digest", "counts"),
        "at, id",
    ),
    "import_links": (
        (
            "source",
            "kind",
            "source_uuid",
            "entity_id",
            "content_digest",
            "entity_version",
            "import_id",
            "joined",
        ),
        "source, kind, source_uuid",
    ),
    "history": (
        (
            "id",
            "at",
            "user_id",
            "entity_type",
            "entity_id",
            "version",
            "action",
            "fields",
            "import_id",
        ),
        "id",
    ),
}
# Sessions and the feed's own notes are no data of the household, and ``changes`` repeats it.
LEFT_OUT_TABLES = frozenset({"sessions", "meta", "changes"})
LEFT_OUT_COLUMNS = frozenset({("users", "password_hash")})
_JSON = frozenset(
    {
        ("sheet_versions", "layout"),
        ("imports", "counts"),
        ("history", "fields"),
        ("play_originals", "original"),
        ("plays", "sheet_repeats"),
    }
)

CSV_COLUMNS = (
    "Play ID",
    "Date",
    "Game",
    "Place",
    "Minutes",
    "Expansions",
    "Ignored",
    "Online",
    "Notes",
    "Winner note",
    "Person",
    "Score",
    "Total",
    "Winner",
    "Team",
    "Role",
    "Start player",
    "New to game",
    "Entered",
    "BoardGameGeek play ID",
)
# A spreadsheet would run a cell that starts like this, also behind quotes and spaces.
FORMULA = re.compile(r"^['\s]*[=+\-@\uff1d\uff0b\uff0d\uff20]|^['\s]*[\t\r\n]")
_NUMBER = re.compile(r"-?[0-9]+(?:\.[0-9]+)?")


class Busy(Exception):
    """As many exports as are allowed are being made."""


class NoRoom(Exception):
    """There is no room for the copy an export is read from."""


def safe(text: str) -> str:
    """The text as a cell that no spreadsheet runs. A plain number such as ``-3`` stays."""
    if _NUMBER.fullmatch(text):
        return text
    return f"'{text}" if FORMULA.match(text) else text


def clean_up(config_dir: Path) -> None:
    """Remove the copies that exports of a killed run left."""
    for left in config_dir.glob(f"{PREFIX}*"):
        left.unlink(missing_ok=True)


class Places:
    """The exports that may run at once."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.taken = 0

    @property
    def busy(self) -> bool:
        return self.taken >= AT_ONCE

    def take(self) -> None:
        with self._lock:
            if self.busy:
                raise Busy
            self.taken += 1

    def give_back(self) -> None:
        with self._lock:
            self.taken -= 1


class Export:
    """One download: its place, its copy of the database and the connection to it.

    ``close`` frees all three, and may be called more than once.
    """

    def __init__(self, config_dir: Path, places: Places, now: datetime) -> None:
        self.now = now
        self._config = config_dir
        self._places = places
        self._copy = config_dir / f"{PREFIX}{secrets.token_hex(8)}"
        self._connection: sqlite3.Connection | None = None
        self._open = True
        places.take()
        try:
            self._room()
            copy_database(config_dir / DATABASE, self._copy)
            self._copy.chmod(0o600)
            # Each piece of a streamed reply may be made in another thread.
            self._connection = sqlite3.connect(self._copy, check_same_thread=False)
            self._connection.row_factory = sqlite3.Row
        except BaseException:
            self.close()
            raise

    def close(self) -> None:
        if not self._open:
            return
        self._open = False
        try:
            if self._connection is not None:
                self._connection.close()
            self._copy.unlink(missing_ok=True)
        finally:
            self._places.give_back()

    def _room(self) -> None:
        database = self._config / DATABASE
        size = sum(
            path.stat().st_size
            for path in (database, database.with_name(f"{DATABASE}-wal"))
            if path.exists()
        )
        needed = size * 105 // 100 + SPARE
        free = shutil.disk_usage(self._config).free
        if free < needed:
            raise NoRoom(
                f"There is not enough room for an export: it needs {words_for_bytes(needed)}"
                f" and {words_for_bytes(free)} is free"
            )

    @property
    def db(self) -> sqlite3.Connection:
        assert self._connection is not None  # noqa: S101 - only used while open
        return self._connection


def _document(export: Export) -> Generator[str]:
    """One table after another, one row at a time."""
    head = {
        "format": FORMAT,
        "version": 1,
        "app": __version__,
        "made_at": format_time(export.now),
    }
    yield json.dumps(head)[:-1] + ', "tables": {'
    for number, (table, (columns, order)) in enumerate(TABLES.items()):
        yield ("," if number else "") + f"\n{json.dumps(table)}: ["
        rows = export.db.execute(f"SELECT {', '.join(columns)} FROM {table} ORDER BY {order}")
        for at, row in enumerate(rows):
            record: dict[str, Any] = dict(zip(columns, row, strict=True))
            for name in columns:
                if (table, name) in _JSON and record[name] is not None:
                    record[name] = json.loads(record[name])
            yield ("," if at else "") + "\n" + json.dumps(record, ensure_ascii=False)
        yield "\n]"
    yield "\n}}\n"


def everything(export: Export) -> Generator[bytes]:
    """The JSON file, in pieces."""
    try:
        held: list[str] = []
        size = 0
        for piece in _document(export):
            held.append(piece)
            size += len(piece)
            if size >= 1 << 16:
                yield "".join(held).encode()
                held, size = [], 0
        yield "".join(held).encode()
    finally:
        export.close()


def _word(flag: int) -> str:
    return "yes" if flag else "no"


def _text(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value)


def _rows(export: Export) -> Generator[list[str]]:
    """One row for each person in each play; a play without seats gets one."""
    yield list(CSV_COLUMNS)
    expansions: dict[str, list[str]] = {}
    for row in export.db.execute(
        "SELECT e.play_id, g.name FROM play_expansions e JOIN games g ON g.id = e.game_id"
        " ORDER BY e.play_id, g.name"
    ):
        expansions.setdefault(row[0], []).append(row[1])
    for row in export.db.execute(
        "SELECT p.id, p.played_on, g.name AS game, l.name AS place, p.duration_minutes,"
        " p.ignored, p.online, p.comments, p.winner_note, s.id AS seat,"
        " CASE WHEN w.is_anonymous = 0 THEN w.name ELSE COALESCE(s.name_on_play, ?) END AS person,"
        " s.score_text, s.score_total, s.winner, s.team, s.role, s.start_player, s.new_to_game,"
        " p.entered_at, p.bgg_play_id"
        " FROM plays p CROSS JOIN games g ON g.id = p.game_id"
        " LEFT JOIN places l ON l.id = p.place_id"
        " LEFT JOIN play_players s ON s.play_id = p.id"
        " LEFT JOIN players w ON w.id = s.player_id"
        f" WHERE p.deleted_at IS NULL ORDER BY {ORDER}, s.position",
        (NOBODY,),
    ):
        seated = row["seat"] is not None
        values = [
            row["id"],
            row["played_on"],
            row["game"],
            row["place"],
            row["duration_minutes"],
            "; ".join(expansions.get(row["id"], [])),
            _word(row["ignored"]),
            _word(row["online"]),
            row["comments"],
            row["winner_note"],
            row["person"] if seated else None,
            row["score_text"],
            row["score_total"],
            _word(row["winner"]) if seated else None,
            row["team"],
            row["role"],
            _word(row["start_player"]) if seated else None,
            _word(row["new_to_game"]) if seated else None,
            row["entered_at"],
            row["bgg_play_id"],
        ]
        yield [safe(_text(value)) for value in values]


def plays_csv(export: Export) -> Generator[bytes]:
    """Live plays, newest first, as UTF-8 with a byte-order mark."""
    try:
        line = io.StringIO()
        writer = csv.writer(line, quoting=csv.QUOTE_ALL, lineterminator="\r\n")
        line.write("\ufeff")
        for row in _rows(export):
            writer.writerow(row)
            if line.tell() >= 1 << 16:
                yield line.getvalue().encode()
                line.seek(0)
                line.truncate()
        yield line.getvalue().encode()
    finally:
        export.close()
