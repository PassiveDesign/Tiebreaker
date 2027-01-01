"""Apply the numbered SQL migrations, tracked by ``PRAGMA user_version``."""

import re
import sqlite3
from collections.abc import Callable
from pathlib import Path

MIGRATIONS = Path(__file__).parent / "migrations"
_NAME = re.compile(r"([0-9]{4})_[a-z0-9_]+\.sql")


class MigrationError(RuntimeError):
    """The database or the migration files cannot be used."""


def _numbered(directory: Path) -> list[Path]:
    files: dict[int, Path] = {}
    for path in sorted(directory.glob("*.sql")):
        match = _NAME.fullmatch(path.name)
        if not match:
            raise MigrationError(f"Migration file name is not NNNN_name.sql: {path.name}")
        number = int(match[1])
        if number in files:
            raise MigrationError(f"Two migrations have the number {number}")
        files[number] = path
    if sorted(files) != list(range(1, len(files) + 1)):
        raise MigrationError("Migration numbers have a gap")
    return [files[number] for number in sorted(files)]


def migrate(
    database_path: Path,
    directory: Path = MIGRATIONS,
    before: Callable[[], object] | None = None,
) -> int:
    """Bring the database up to date and return its schema version.

    ``before`` is called once, before the first script, when a database that already holds
    something is about to be changed. If it raises, nothing has been changed.
    """
    scripts = _numbered(directory)
    connection = sqlite3.connect(database_path, autocommit=True)
    try:
        current = int(connection.execute("PRAGMA user_version").fetchone()[0])
        if current > len(scripts):
            raise MigrationError(
                f"The database is at version {current}, newer than this program ({len(scripts)})"
            )
        if before is not None and 0 < current < len(scripts):
            before()
        for number, path in enumerate(scripts[current:], start=current + 1):
            sql = path.read_text("utf-8")
            try:
                connection.executescript(
                    f"BEGIN IMMEDIATE;\n{sql}\nPRAGMA user_version = {number};\nCOMMIT;"
                )
            except sqlite3.Error:
                if connection.in_transaction:
                    connection.execute("ROLLBACK")
                raise
        return len(scripts)
    finally:
        connection.close()
