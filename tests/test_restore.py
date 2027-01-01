"""Restore: checked first, the current data kept aside, and everyone signed out."""

import json
import os
import shutil
import sqlite3
import subprocess
import sys
from collections.abc import Iterator
from datetime import UTC
from pathlib import Path
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from tests.conftest import PASSPHRASE, Account, FakeClock, make_client
from tests.test_backups import add_play, flip, folder, furnish, old_data, schema_of, start, take
from tiebreaker import backups as module
from tiebreaker import restore, running
from tiebreaker.backups import Backup, Backups
from tiebreaker.config import Settings

# For the programs started here, which do not have pytest's import path.
ENV = {**os.environ, "PYTHONPATH": str(Path(module.__file__).parents[1])}


@pytest.fixture(autouse=True)
def no_lock_left(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    """A restore keeps its lock until its process ends: here, until the test does."""
    held: list[int] = []
    real = running.hold

    def hold(config_dir: Path, wait: float = 0) -> int:
        handle = real(config_dir, wait)
        held.append(handle)
        return handle

    monkeypatch.setattr(running, "hold", hold)
    yield
    for handle in held:
        os.close(handle)


def release(monkeypatch: pytest.MonkeyPatch) -> None:
    """End the lock of the run before, as the end of its process would."""
    monkeypatch.setattr(running, "hold", lambda config_dir, wait=0: -1)


def everything(config: Path) -> dict[str, str]:
    """A hash of every file, apart from the lock and the backups' status."""
    return {
        path.relative_to(config).as_posix(): module.digest(path)
        for path in sorted(config.rglob("*"))
        if path.is_file() and path.name not in (".running", "tiebreaker.db-shm")
    }


def rows(database: Path) -> dict[str, list[tuple[Any, ...]]]:
    connection = sqlite3.connect(database)
    try:
        tables = connection.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
        return {
            name: sorted(connection.execute(f'SELECT * FROM "{name}"').fetchall(), key=repr)  # noqa: S608
            for (name,) in tables.fetchall()
            if name not in ("sessions", "meta", "sqlite_sequence")
        }
    finally:
        connection.close()


def household(client: TestClient, app: FastAPI) -> Backup:
    furnish(client)
    return take(app)


def test_a_round_trip_gives_back_the_same_rows(
    client: TestClient, app: FastAPI, settings: Settings, account: Account, clock: FakeClock
) -> None:
    config = settings.config_dir
    backup = household(client, app)
    before = rows(config / "tiebreaker.db")
    add_play(client)
    said = restore.restore(config, "latest", clock)
    assert backup.name in said
    assert f"{len(before['plays'])} plays and {len(before['games'])} games" in said
    assert "sign in again" in said
    assert rows(config / "tiebreaker.db") == before
    (aside,) = config.glob("before-restore-*")
    assert (aside / "tiebreaker.db").is_file()
    assert not (config / "restore.json").exists()
    assert not (config / ".restore").exists()


def test_everyone_is_signed_out_and_the_old_password_works(
    client: TestClient, app: FastAPI, settings: Settings, account: Account, clock: FakeClock
) -> None:
    household(client, app)
    restore.restore(settings.config_dir, "latest", clock)
    with make_client(start(settings.config_dir)) as after:
        after.cookies = client.cookies
        assert after.get("/api/v1/overview").status_code == 401
        after.cookies.clear()
        body = {"username": "first", "password": PASSPHRASE}
        assert after.post("/api/v1/session", json=body).status_code == 200


def test_a_cursor_from_after_the_backup_starts_again(
    client: TestClient, app: FastAPI, settings: Settings, account: Account, clock: FakeClock
) -> None:
    household(client, app)
    add_play(client)
    cursor = client.get("/api/v1/sync?limit=500").json()["next"]
    restore.restore(settings.config_dir, "latest", clock)
    with make_client(start(settings.config_dir)) as after:
        body = {"username": "first", "password": PASSPHRASE}
        assert after.post("/api/v1/session", json=body).status_code == 200
        assert after.get(f"/api/v1/sync?since={cursor}").status_code == 410
        # Also once the numbers have passed the cursor's.
        for _ in range(3):
            add_play(after)
        assert after.get(f"/api/v1/sync?since={cursor}").status_code == 410


def test_it_is_refused_while_the_server_runs(
    client: TestClient, app: FastAPI, settings: Settings, account: Account, clock: FakeClock
) -> None:
    household(client, app)
    holder = subprocess.Popen(  # noqa: S603 - this interpreter, and fixed code
        [
            sys.executable,
            "-c",
            "import sys, time; from pathlib import Path; from tiebreaker import running;"
            " running.hold(Path(sys.argv[1])); print(flush=True); time.sleep(60)",
            str(settings.config_dir),
        ],
        stdout=subprocess.PIPE,
        env=ENV,
    )
    try:
        assert holder.stdout is not None
        assert holder.stdout.readline() == b"\n"
        with pytest.raises(restore.Refused, match="still running. Stop it first"):
            restore.restore(settings.config_dir, "latest", clock)
    finally:
        holder.kill()
        holder.wait()
    assert not list(settings.config_dir.glob("before-restore-*"))


def break_database(backup: Path) -> None:
    flip(backup / "tiebreaker.db")


def break_manifest(backup: Path) -> None:
    (backup / "manifest.json").write_text("not this")


@pytest.mark.parametrize("damage", [break_database, break_manifest])
@pytest.mark.parametrize("which", ["latest", "name"])
def test_a_damaged_backup_is_refused_and_nothing_changes(
    client: TestClient,
    app: FastAPI,
    settings: Settings,
    account: Account,
    clock: FakeClock,
    damage: Any,
    which: str,
) -> None:
    config = settings.config_dir
    backup = household(client, app)
    damage(folder(settings, backup))
    before = everything(config)
    with pytest.raises(restore.Refused):
        restore.restore(config, backup.name if which == "name" else which, clock)
    assert everything(config) == before


def test_a_damaged_one_names_the_newest_good_one(
    client: TestClient, app: FastAPI, settings: Settings, account: Account, clock: FakeClock
) -> None:
    older = household(client, app)
    clock.advance(days=1)
    newer = take(app)
    flip(folder(settings, newer) / "tiebreaker.db")
    with pytest.raises(restore.Refused, match=f"The newest good one is {older.name}"):
        restore.restore(settings.config_dir, "latest", clock)


def test_names_that_are_not_backups_are_refused(
    client: TestClient, app: FastAPI, settings: Settings, account: Account, clock: FakeClock
) -> None:
    household(client, app)
    for which in ("nothing", "..", "../backups", "before-upgrade"):
        with pytest.raises(restore.Refused):
            restore.restore(settings.config_dir, which, clock)


def test_too_little_room_is_refused(
    client: TestClient,
    app: FastAPI,
    settings: Settings,
    account: Account,
    clock: FakeClock,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    household(client, app)
    before = everything(settings.config_dir)
    real = shutil.disk_usage
    monkeypatch.setattr(shutil, "disk_usage", lambda path: real(path)._replace(free=1000))
    with pytest.raises(restore.Refused, match="not enough room"):
        restore.restore(settings.config_dir, "latest", clock)
    assert everything(settings.config_dir) == before


class Killed(BaseException):
    pass


@pytest.mark.parametrize("renames", range(1, 5))
def test_killed_after_each_rename_it_finishes_when_run_again(
    client: TestClient,
    app: FastAPI,
    settings: Settings,
    account: Account,
    clock: FakeClock,
    monkeypatch: pytest.MonkeyPatch,
    renames: int,
) -> None:
    config = settings.config_dir
    household(client, app)
    wanted = rows(config / "tiebreaker.db")
    add_play(client)
    old = rows(config / "tiebreaker.db")
    # A log left open, so that there are three things to move aside and one to put in.
    holder = sqlite3.connect(config / "tiebreaker.db")
    holder.execute("SELECT 1 FROM plays").fetchall()
    real, done = Path.rename, [0]

    def rename(self: Path, target: Path) -> Path:
        moved = real(self, target)
        if self.parent == config or self.parent.name == ".restore":
            done[0] += 1
            if done[0] == renames:
                raise Killed
        return moved

    monkeypatch.setattr(Path, "rename", rename)
    try:
        with pytest.raises(Killed):
            restore.restore(config, "latest", clock)
        assert restore.unfinished(config)
        monkeypatch.setattr(Path, "rename", real)
        release(monkeypatch)
        restore.restore(config, "latest", clock)
    finally:
        holder.close()
    assert not restore.unfinished(config)
    assert rows(config / "tiebreaker.db") == wanted
    (aside,) = config.glob("before-restore-*")
    assert rows(aside / "tiebreaker.db") == old


def test_into_an_emptied_folder_with_only_the_backups(
    client: TestClient, app: FastAPI, settings: Settings, account: Account, clock: FakeClock
) -> None:
    config = settings.config_dir
    household(client, app)
    wanted = rows(config / "tiebreaker.db")
    for path in config.iterdir():
        if path.name != "backups":
            shutil.rmtree(path) if path.is_dir() else path.unlink()
    restore.restore(config, "latest", clock)
    assert rows(config / "tiebreaker.db") == wanted


def test_the_commands(
    client: TestClient, app: FastAPI, settings: Settings, account: Account
) -> None:
    backup = household(client, app)

    def command(*arguments: str) -> subprocess.CompletedProcess[str]:
        return subprocess.run(  # noqa: S603 - this interpreter and fixed words
            [sys.executable, "-m", "tiebreaker", "--config-dir", str(settings.config_dir)]
            + list(arguments),
            capture_output=True,
            text=True,
            timeout=60,
            env=ENV,
        )

    listed = command("backups")
    assert listed.returncode == 0, listed.stderr
    assert backup.name in listed.stdout
    assert f"{backup.counts['plays']} plays  6 games" in listed.stdout
    refused = command("restore", "nothing")
    assert refused.returncode == 1
    assert refused.stderr.strip().endswith("Nothing was changed.")
    (settings.config_dir / "restore.json").write_text(json.dumps({"aside": "a", "names": []}))
    server = command()
    assert server.returncode == 1
    assert "A restore was not finished. Run it again" in server.stderr
    (settings.config_dir / "restore.json").unlink()
    restored = command("restore", "latest")
    assert restored.returncode == 0, restored.stderr
    assert "Restored" in restored.stdout
    assert Backups(settings.config_dir, FakeClock(), UTC, "UTC").good()


def test_a_backup_from_before_an_upgrade_opens_again(tmp_path: Path, clock: FakeClock) -> None:
    old_data(tmp_path)
    start(tmp_path)
    said = restore.restore(tmp_path, "before-upgrade", clock)
    assert "1 plays and 1 games" in said
    assert schema_of(tmp_path / "tiebreaker.db") == 1
    app = start(tmp_path)
    with app.state.database.read() as connection:
        assert connection.execute("SELECT name FROM games").fetchone()[0] == "Example Game"
