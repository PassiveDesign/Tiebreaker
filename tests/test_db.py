import shutil
import sqlite3
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from tiebreaker.db import Database, sqlite_has_wal_fix
from tiebreaker.migrate import MIGRATIONS, MigrationError, migrate


def schema(path: Path) -> tuple[int, list[str]]:
    connection = sqlite3.connect(path)
    try:
        version = connection.execute("PRAGMA user_version").fetchone()[0]
        rows = connection.execute("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY 1")
        return version, [row[0] for row in rows]
    finally:
        connection.close()


def test_fresh_migrate_then_nothing_changes(tmp_path: Path) -> None:
    path = tmp_path / "a.db"
    latest = migrate(path)
    first = schema(path)
    assert first[0] == latest
    assert any("CREATE TABLE changes" in sql for sql in first[1])
    with Database(path).read() as connection:
        feed_id = connection.execute("SELECT value FROM meta WHERE key='feed_id'").fetchone()[0]
        assert connection.execute("PRAGMA journal_mode").fetchone()[0] == "wal"
    assert migrate(path) == latest
    assert schema(path) == first
    with Database(path).read() as connection:
        again = connection.execute("SELECT value FROM meta WHERE key='feed_id'").fetchone()[0]
    assert again == feed_id
    assert len(feed_id) == 32


def test_failing_migration_changes_nothing(tmp_path: Path) -> None:
    directory = tmp_path / "migrations"
    shutil.copytree(MIGRATIONS, directory)
    path = tmp_path / "a.db"
    latest = migrate(path, directory)
    before = schema(path)
    bad = directory / f"{latest + 1:04d}_bad.sql"
    bad.write_text("CREATE TABLE extra (id INTEGER);\nINSERT INTO missing VALUES (1);\n")
    with pytest.raises(sqlite3.Error):
        migrate(path, directory)
    assert schema(path) == before


def test_newer_database_is_refused(tmp_path: Path) -> None:
    path = tmp_path / "a.db"
    latest = migrate(path)
    connection = sqlite3.connect(path)
    connection.execute(f"PRAGMA user_version = {latest + 1}")
    connection.close()
    with pytest.raises(MigrationError, match="newer"):
        migrate(path)


@pytest.mark.parametrize(
    "names",
    [["0001_a.sql", "0003_c.sql"], ["0001_a.sql", "0001_b.sql"], ["1_a.sql"]],
)
def test_bad_numbering_is_refused(tmp_path: Path, names: list[str]) -> None:
    for name in names:
        (tmp_path / name).write_text("SELECT 1;")
    with pytest.raises(MigrationError):
        migrate(tmp_path / "a.db", tmp_path)


def test_write_commits_and_rolls_back(tmp_path: Path) -> None:
    database = Database(tmp_path / "a.db")
    with database.write() as connection:
        connection.execute("CREATE TABLE t (x INTEGER)")
        connection.execute("INSERT INTO t VALUES (1)")
    with pytest.raises(RuntimeError), database.write() as connection:
        connection.execute("INSERT INTO t VALUES (2)")
        raise RuntimeError("stop")
    with database.read() as connection:
        assert [row[0] for row in connection.execute("SELECT x FROM t")] == [1]


@pytest.mark.parametrize(
    ("version", "fixed"),
    [
        ((3, 46, 1), False),
        ((3, 51, 2), False),
        ((3, 50, 6), False),
        ((3, 44, 5), False),
        ((3, 44, 6), True),
        ((3, 50, 7), True),
        ((3, 51, 3), True),
        ((3, 54, 1), True),
    ],
)
def test_sqlite_has_wal_fix(version: tuple[int, int, int], fixed: bool) -> None:
    assert sqlite_has_wal_fix(version) is fixed


def test_health_reports_an_unreadable_database(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    def broken(self: Database) -> None:
        raise sqlite3.OperationalError("gone")

    monkeypatch.setattr(Database, "read", broken)
    assert client.get("/api/health").status_code == 503
