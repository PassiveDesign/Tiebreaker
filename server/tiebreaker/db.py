"""SQLite access: one short-lived connection per unit of work."""

import logging
import sqlite3
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Annotated, cast

from fastapi import Depends, Request

from tiebreaker.text import fold

logger = logging.getLogger("tiebreaker")

# One writer at a time in this process, whichever Database object is used.
_WRITE_LOCK = threading.Lock()


def sqlite_has_wal_fix(version: tuple[int, int, int]) -> bool:
    """Whether this SQLite has the fix for the WAL-reset corruption bug."""
    if version >= (3, 51, 3):
        return True
    major_minor, patch = version[:2], version[2]
    return (major_minor == (3, 50) and patch >= 7) or (major_minor == (3, 44) and patch >= 6)


def copy_database(source: Path, target: Path) -> None:
    """A copy of a database that may be in use, by SQLite's own backup, as one file.

    One step, so that writes made meanwhile cannot make it start again.
    """
    if not source.is_file():
        raise FileNotFoundError(source)
    reader = sqlite3.connect(source, autocommit=True)
    try:
        writer = sqlite3.connect(target, autocommit=True)
        try:
            reader.backup(writer)
            writer.execute("PRAGMA journal_mode=DELETE")
        finally:
            writer.close()
    finally:
        reader.close()


class Database:
    def __init__(self, path: Path) -> None:
        self.path = path
        connection = self._connect()
        try:
            connection.execute("PRAGMA journal_mode=WAL")
        finally:
            connection.close()
        if not sqlite_has_wal_fix(sqlite3.sqlite_version_info):
            logger.warning(
                "SQLite %s has a known WAL corruption bug; use 3.51.3 or later",
                sqlite3.sqlite_version,
            )

    def _connect(self) -> sqlite3.Connection:
        connection = sqlite3.connect(self.path, autocommit=True)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys=ON")
        connection.execute("PRAGMA busy_timeout=5000")
        connection.execute("PRAGMA synchronous=FULL")
        connection.create_function("fold", 1, fold, deterministic=True)
        return connection

    @contextmanager
    def read(self) -> Iterator[sqlite3.Connection]:
        connection = self._connect()
        try:
            connection.execute("BEGIN")
            yield connection
        finally:
            # Closing discards the read transaction.
            connection.close()

    @contextmanager
    def write(self) -> Iterator[sqlite3.Connection]:
        with _WRITE_LOCK:
            connection = self._connect()
            try:
                connection.execute("BEGIN IMMEDIATE")
                try:
                    yield connection
                    connection.execute("COMMIT")
                except BaseException:
                    if connection.in_transaction:
                        connection.execute("ROLLBACK")
                    raise
            finally:
                connection.close()


def get_database(request: Request) -> Database:
    return cast(Database, request.app.state.database)


DatabaseDep = Annotated[Database, Depends(get_database)]
