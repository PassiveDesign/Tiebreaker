"""Backups: complete, checked, 14 kept, made by themselves, and taken before any upgrade."""

import errno
import shutil
import sqlite3
import threading
import time as clock_time
from datetime import UTC, datetime, time, timedelta
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from tests import exports
from tests.conftest import Account, FakeClock, cheap_hasher, claim, make_client
from tests.test_import_api import send
from tiebreaker import backups as module
from tiebreaker.app import create_app
from tiebreaker.backups import Backup, BackupError, Backups, verify
from tiebreaker.config import Settings
from tiebreaker.db import Database
from tiebreaker.migrate import MIGRATIONS, migrate

AT = "2026-01-01T00:00:00Z"


def take(app: FastAPI, kind: str = "asked") -> Backup:
    made: Backup = app.state.backups.take(kind)
    return made


def furnish(client: TestClient) -> None:
    """Games, players, places and plays, from an invented export."""
    assert send(client, exports.everything()).status_code == 201


def add_play(client: TestClient) -> str:
    with client.app.state.database.read() as connection:  # type: ignore[attr-defined]
        game = connection.execute("SELECT id FROM games LIMIT 1").fetchone()[0]
        player = connection.execute(
            "SELECT id FROM players WHERE is_anonymous = 0 LIMIT 1"
        ).fetchone()[0]
    body = {"game_id": game, "played_on": "2026-01-01", "players": [{"player_id": player}]}
    response = client.post("/api/v1/plays", json=body)
    assert response.status_code == 201, response.text
    return str(response.json()["play"]["id"])


def folder(settings: Settings, backup: Backup) -> Path:
    return settings.config_dir / "backups" / backup.name


def names(app: FastAPI) -> list[str]:
    return [backup.name for backup in app.state.backups.good()]


def flip(path: Path) -> None:
    data = bytearray(path.read_bytes())
    data[len(data) // 2] ^= 0xFF
    path.write_bytes(data)


def test_a_backup_holds_every_row(
    client: TestClient, app: FastAPI, settings: Settings, account: Account
) -> None:
    furnish(client)
    made = take(app)
    with app.state.database.read() as connection:
        tables = connection.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
        ).fetchall()
        rows = {
            name: connection.execute(f'SELECT * FROM "{name}"').fetchall()  # noqa: S608
            for (name,) in tables
        }
    assert made.counts == {name: len(found) for name, found in rows.items()}
    assert made.counts["plays"] == len(exports.everything()["plays"])
    with sqlite3.connect(folder(settings, made) / "tiebreaker.db") as held:
        for name, found in rows.items():
            copied = held.execute(f'SELECT * FROM "{name}"').fetchall()  # noqa: S608
            assert copied == [tuple(row) for row in found]
    verify(folder(settings, made), made)

    backups = settings.config_dir / "backups"
    for path in [backups, *backups.rglob("*")]:
        assert path.stat().st_mode & 0o777 == (0o700 if path.is_dir() else 0o600), path
    assert "restore latest" in (backups / "README.txt").read_text()


def test_a_backup_taken_while_plays_are_written_is_consistent(
    client: TestClient, app: FastAPI, settings: Settings, account: Account
) -> None:
    furnish(client)
    enough = threading.Event()
    added: list[str] = []

    def adding() -> None:
        while not enough.is_set():
            added.append(add_play(client))

    thread = threading.Thread(target=adding)
    thread.start()
    try:
        made = []
        for _ in range(8):
            before = len(added)
            while len(added) == before and thread.is_alive():
                thread.join(0.005)
            made.append(take(app))
    finally:
        enough.set()
        thread.join()
    for backup in made:
        with sqlite3.connect(folder(settings, backup) / "tiebreaker.db") as held:
            lonely = held.execute(
                "SELECT COUNT(*) FROM plays p WHERE"
                " NOT EXISTS (SELECT 1 FROM play_players s WHERE s.play_id = p.id)"
            ).fetchone()[0]
            changes = held.execute("SELECT COUNT(*) FROM changes WHERE entity_type = 'play'")
            history = held.execute("SELECT COUNT(*) FROM history WHERE entity_type = 'play'")
            assert lonely == 0
            assert changes.fetchone()[0] == history.fetchone()[0]
    assert made[-1].counts["plays"] > made[0].counts["plays"]


def test_the_fifteenth_backup_removes_the_oldest(
    client: TestClient, app: FastAPI, account: Account, clock: FakeClock
) -> None:
    made = []
    for turn in range(15):
        clock.advance(days=turn % 2)  # some in the same second
        made.append(take(app).name)
    assert names(app) == made[:0:-1]
    assert not (app.state.backups.folder / made[0]).exists()


def test_an_unfinished_one_never_counts(
    client: TestClient, app: FastAPI, settings: Settings, account: Account
) -> None:
    good = take(app)
    left = settings.config_dir / "backups" / ".making-abc"
    shutil.copytree(folder(settings, good), left)
    (settings.config_dir / ".backup-abc").write_bytes(b"left")
    assert names(app) == [good.name]
    assert app.state.backups.damaged() == []
    take(app)
    assert not left.exists()
    assert not (settings.config_dir / ".backup-abc").exists()


def test_a_damaged_one_never_pushes_out_a_good_one(
    client: TestClient, app: FastAPI, settings: Settings, account: Account, clock: FakeClock
) -> None:
    made = []
    for _ in range(14):
        clock.advance(days=1)
        made.append(take(app))
    flip(folder(settings, made[-1]) / "tiebreaker.db")
    clock.advance(days=1)
    take(app)
    assert folder(settings, made[0]).exists()  # 14 good ones are still there
    assert folder(settings, made[-1]).exists()
    # Older than every one that is kept, a damaged one goes.
    flip(folder(settings, made[0]) / "tiebreaker.db")
    clock.advance(days=1)
    take(app)
    clock.advance(days=1)
    take(app)
    assert not folder(settings, made[0]).exists()


def test_too_little_room_is_refused_first(
    client: TestClient,
    app: FastAPI,
    account: Account,
    clock: FakeClock,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    good = take(app)
    real = shutil.disk_usage
    monkeypatch.setattr(shutil, "disk_usage", lambda path: real(path)._replace(free=300_000_000))
    monkeypatch.setattr(module, "SPARE", 1_200_000_000)
    clock.advance(days=1)
    with pytest.raises(BackupError, match=r"needs 1\.2 GB and 300\.0 MB is free"):
        take(app)
    assert names(app) == [good.name]
    assert "not enough room" in app.state.backups.status()["problem"]["message"]


def test_a_log_file_that_goes_while_room_is_measured(
    client: TestClient, app: FastAPI, account: Account, monkeypatch: pytest.MonkeyPatch
) -> None:
    # SQLite removes the -wal file when its last connection closes, at any moment.
    exists, stat = Path.exists, Path.stat

    def gone(path: Path, **how: Any) -> Any:
        if path.name.endswith("-wal"):
            raise FileNotFoundError(path)
        return stat(path, **how)

    monkeypatch.setattr(
        Path, "exists", lambda path, **how: path.name.endswith("-wal") or exists(path, **how)
    )
    monkeypatch.setattr(Path, "stat", gone)
    assert take(app).name


@pytest.mark.parametrize(
    ("name", "error"),
    [
        ("copy_private", OSError(errno.ENOSPC, "No space left on device")),
        ("copy_database", sqlite3.OperationalError("database or disk is full")),
    ],
)
def test_a_disk_that_fills_up_half_way(
    client: TestClient,
    app: FastAPI,
    settings: Settings,
    account: Account,
    clock: FakeClock,
    monkeypatch: pytest.MonkeyPatch,
    name: str,
    error: Exception,
) -> None:
    good = take(app)

    def full(*_: object) -> None:
        raise error

    monkeypatch.setattr(module, name, full)
    furnish(client)
    clock.advance(days=1)
    with pytest.raises(BackupError, match="not enough room"):
        take(app)
    assert names(app) == [good.name]
    assert not list((settings.config_dir / "backups").glob(".making-*"))
    assert not list(settings.config_dir.glob(".backup-*"))
    add_play(client)


def test_the_server_makes_one_by_itself_once_there_is_an_account(
    settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("tiebreaker.app.BACKUP_CHECK_SECONDS", 0.05)
    app = create_app(settings, hasher=cheap_hasher(), background=True)
    with make_client(app) as client:
        clock_time.sleep(0.3)
        assert app.state.backups.good() == []
        claim(client, app)
        for _ in range(200):
            if app.state.backups.good():
                break
            clock_time.sleep(0.05)
        clock_time.sleep(0.3)
    [made] = app.state.backups.good()
    assert made.kind == "nightly"


def nobody_yet(config: Path) -> None:
    migrate(config / "tiebreaker.db")


def a_person(config: Path, since: datetime) -> None:
    nobody_yet(config)
    at = since.strftime("%Y-%m-%dT%H:%M:%SZ")
    with Database(config / "tiebreaker.db").write() as connection:
        connection.execute(
            "INSERT INTO users (id, username, display_name, password_hash, created_at, updated_at)"
            " VALUES ('u', 'one', 'One', 'x', ?, ?)",
            (at, at),
        )


@pytest.mark.parametrize(
    ("zone", "day"),
    [
        ("UTC", "2026-06-10"),
        ("Australia/Sydney", "2026-06-10"),
        ("Australia/Sydney", "2026-04-05"),  # the clocks go back
        ("Australia/Sydney", "2026-10-04"),  # and forward
        ("Europe/London", "2026-03-29"),
        ("Europe/London", "2026-10-25"),
    ],
)
def test_due(tmp_path: Path, zone: str, day: str) -> None:
    clock = FakeClock()
    local = ZoneInfo(zone)
    night = datetime.combine(datetime.fromisoformat(day).date(), time(3, 30), local)
    night = night.astimezone(UTC)
    a_person(tmp_path, night - timedelta(days=30))
    backups = Backups(tmp_path, clock, local, zone)

    clock.moment = night - timedelta(days=1) + timedelta(hours=2)
    assert backups.due()  # none yet
    backups.take("nightly")
    assert not backups.due()
    clock.moment = night - timedelta(minutes=1)
    assert not backups.due()
    clock.moment = night + timedelta(minutes=1)
    assert backups.due()
    backups.take("nightly")
    clock.moment = night + timedelta(hours=12)
    assert not backups.due()
    # A night that was missed, and one that was missed by days.
    clock.moment = night + timedelta(days=4)
    assert backups.due()


def test_due_waits_an_hour_after_a_failure_and_needs_a_person(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    clock = FakeClock()
    nobody_yet(tmp_path)
    backups = Backups(tmp_path, clock, UTC, "UTC")
    assert not backups.due()
    a_person(tmp_path, clock.now())

    def broken(*_: object) -> None:
        raise OSError("no")

    monkeypatch.setattr(module, "copy_database", broken)
    with pytest.raises(BackupError, match="The log says why"):
        backups.take("nightly")
    clock.advance(minutes=59)
    assert not backups.due()
    clock.advance(minutes=2)
    assert backups.due()


def test_status_words(
    client: TestClient,
    app: FastAPI,
    settings: Settings,
    clock: FakeClock,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    status = app.state.backups.status
    clock.advance(days=30)
    assert status()["attention"] == ""  # nobody has an account yet
    claim(client, app)
    assert (status()["attention"], status()["last"]) == ("", None)
    clock.advance(hours=49)
    assert status()["attention"] == "none"
    take(app)
    assert status()["attention"] == ""
    assert (status()["last"]["plays"], status()["last"]["games"]) == (0, 0)
    assert status()["next_at"] > AT
    clock.advance(hours=49)
    assert status()["attention"] == "old"

    def broken(*_: object) -> None:
        raise OSError("no")

    monkeypatch.setattr(module, "copy_database", broken)
    with pytest.raises(BackupError):
        take(app)
    assert status()["attention"] == "failed"
    # Kept over a restart, and cleared by the next good one.
    again = Backups(settings.config_dir, clock, UTC, "UTC")
    assert again.status()["problem"] == status()["problem"]
    monkeypatch.undo()
    take(app)
    assert (status()["attention"], status()["problem"]) == ("", None)


def test_the_routes_need_sign_in_and_the_header(app: FastAPI) -> None:
    with make_client(app) as client, TestClient(app) as stranger:
        assert stranger.get("/api/v1/backups").status_code == 401
        assert stranger.post("/api/v1/backups").status_code == 403
        claim(client, app)
        wrong = {"X-Tiebreaker-CSRF": "x"}
        assert client.post("/api/v1/backups", headers=wrong).status_code == 403
        app.state.backups._lock.acquire()
        busy = client.post("/api/v1/backups")
        assert (busy.status_code, busy.json()["detail"]["code"]) == (409, "backup_running")
        assert client.get("/api/v1/backups").json()["running"] is True
        app.state.backups._lock.release()
        assert client.post("/api/v1/backups").status_code == 202
        app.state.backups._thread.join()
        said = client.get("/api/v1/backups").json()
        assert (said["running"], said["kept"], said["last"]["kind"]) == (False, 1, "asked")


def old_data(config: Path) -> Path:
    """A database of the first version with a person and a play in it."""
    scripts = config / "scripts"
    scripts.mkdir()
    shutil.copy(MIGRATIONS / "0001_initial.sql", scripts)
    database = config / "tiebreaker.db"
    assert migrate(database, scripts) == 1
    with Database(database).write() as connection:
        connection.execute(
            "INSERT INTO users (id, username, display_name, password_hash, created_at, updated_at)"
            " VALUES ('u', 'one', 'One', 'x', ?, ?)",
            (AT, AT),
        )
        connection.execute(
            "INSERT INTO games (id, name, created_at, updated_at)"
            " VALUES ('g', 'Example Game', ?, ?)",
            (AT, AT),
        )
        connection.execute(
            "INSERT INTO plays (id, game_id, played_on, created_at, updated_at)"
            " VALUES ('p', 'g', '2025-01-01', ?, ?)",
            (AT, AT),
        )
    shutil.rmtree(scripts)
    return database


def columns_of(database: Path) -> dict[str, list[str]]:
    """Every table and its columns, as they are now."""
    with sqlite3.connect(database) as connection:
        tables = connection.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
        ).fetchall()
        return {
            table: [row[1] for row in connection.execute(f"PRAGMA table_info({table})")]
            for (table,) in tables
        }


def old_rows(database: Path, columns: dict[str, list[str]]) -> dict[str, list[tuple[Any, ...]]]:
    """Every row, in the columns an older version had."""
    with sqlite3.connect(database) as connection:
        return {
            table: sorted(
                connection.execute(f"SELECT {', '.join(names)} FROM {table}").fetchall(),  # noqa: S608
                key=repr,
            )
            for table, names in columns.items()
        }


def schema_of(database: Path) -> int:
    with sqlite3.connect(database) as connection:
        return int(connection.execute("PRAGMA user_version").fetchone()[0])


def start(config: Path) -> FastAPI:
    return create_app(Settings(config_dir=config), hasher=cheap_hasher(), background=False)


def test_an_upgrade_is_backed_up_first(tmp_path: Path) -> None:
    database = old_data(tmp_path)
    columns = columns_of(database)
    before = old_rows(database, columns)
    app = start(tmp_path)
    assert schema_of(database) == len(list(MIGRATIONS.glob("*.sql")))
    (made,) = app.state.backups.good()
    assert (made.kind, made.schema) == ("upgrade", 1)
    assert (made.counts["plays"], made.counts["users"]) == (1, 1)
    assert schema_of(tmp_path / "backups" / made.name / "tiebreaker.db") == 1
    assert old_rows(database, columns) == before
    verify(tmp_path / "backups" / made.name, made)


def test_a_database_of_the_second_version_keeps_every_row(tmp_path: Path) -> None:
    database = old_data(tmp_path)
    scripts = tmp_path / "scripts"
    scripts.mkdir()
    for name in ("0001_initial.sql", "0002_history_and_joining.sql"):
        shutil.copy(MIGRATIONS / name, scripts)
    assert migrate(database, scripts) == 2
    shutil.rmtree(scripts)
    columns = columns_of(database)
    before = old_rows(database, columns)
    app = start(tmp_path)
    assert schema_of(database) == 3
    (made,) = app.state.backups.good()
    assert (made.kind, made.schema) == ("upgrade", 2)
    assert old_rows(database, columns) == before


def test_a_failed_backup_stops_the_upgrade(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    database = old_data(tmp_path)
    before = database.read_bytes()

    def broken(*_: object) -> None:
        raise OSError(errno.EROFS, "Read-only file system")

    monkeypatch.setattr(module, "copy_database", broken)
    with pytest.raises(BackupError, match="cannot be written"):
        start(tmp_path)
    assert database.read_bytes() == before
    assert schema_of(database) == 1
