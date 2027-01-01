"""Put a backup back, with the server stopped.

The backup is checked in full and built beside the data first. Only then is the current data
moved aside and the new put in its place. What has been moved is written down before the
first move, so that a run cut off half-way is finished by running it again.
"""

import json
import shutil
import sqlite3
from datetime import UTC
from pathlib import Path

from tiebreaker import running
from tiebreaker.backups import (
    DATABASE,
    SPARE,
    STATUS,
    Backup,
    BackupError,
    Backups,
    copy_private,
    digest,
    read_backup,
    verify,
    words_for_bytes,
    write_private,
)
from tiebreaker.clock import Clock, format_time
from tiebreaker.migrate import MIGRATIONS

PENDING = "restore.json"
BUILDING = ".restore"
ASIDE = "before-restore-"
# Moved together: the database with its log.
LIVE = (DATABASE, f"{DATABASE}-wal", f"{DATABASE}-shm")
NEW = (DATABASE,)


class Refused(Exception):
    """Why nothing was restored, in one sentence."""


def unfinished(config_dir: Path) -> bool:
    return (config_dir / PENDING).exists()


def _good_words(backups: Backups, apart_from: str) -> str:
    for backup in backups.good():
        if backup.name == apart_from:
            continue
        try:
            verify(backups.folder / backup.name, backup)
        except BackupError:
            continue
        return f" The newest good one is {backup.name}"
    return ""


def _find(backups: Backups, which: str) -> Backup:
    if which in ("latest", "before-upgrade"):
        wanted = [b for b in backups.good() if which == "latest" or b.kind == "upgrade"]
        if not wanted:
            kind = "backup" if which == "latest" else "backup from before an upgrade"
            raise Refused(f"There is no good {kind}")
        found = wanted[0]
    else:
        folder = backups.folder / which
        if Path(which).name != which or not folder.is_dir():
            raise Refused(f"There is no backup called {which}")
        try:
            found = read_backup(folder)
        except (OSError, ValueError):
            raise Refused(f"{which} cannot be read.{_good_words(backups, which)}") from None
    try:
        verify(backups.folder / found.name, found)
    except BackupError as error:
        better = _good_words(backups, found.name)
        raise Refused(f"{found.name} is damaged: {error}.{better}") from None
    if found.schema > len(list(MIGRATIONS.glob("*.sql"))):
        raise Refused(f"{found.name} was made by a newer Tiebreaker than this one")
    return found


def _build(config_dir: Path, backups: Backups, backup: Backup) -> Path:
    """The data as it will be, in a folder beside the data as it is."""
    needed = backup.bytes * 105 // 100 + SPARE
    free = shutil.disk_usage(config_dir).free
    if free < needed:
        raise Refused(
            f"There is not enough room: the restore needs {words_for_bytes(needed)} and"
            f" {words_for_bytes(free)} is free"
        )
    folder = backups.folder / backup.name
    building = config_dir / BUILDING
    shutil.rmtree(building, ignore_errors=True)
    building.mkdir()
    database = building / DATABASE
    if (
        copy_private(folder / DATABASE, database) != backup.database_sha256
        or digest(database) != backup.database_sha256
    ):
        raise Refused("A file did not copy as it is in the backup")
    database.chmod(0o644)
    # Nobody stays signed in, and every phone sees another history and fetches it whole:
    # what it holds may be ahead of what is restored.
    connection = sqlite3.connect(database, autocommit=True)
    try:
        connection.execute("DELETE FROM sessions")
        connection.execute(
            "UPDATE meta SET value = lower(hex(randomblob(16))) WHERE key = 'feed_id'"
        )
    finally:
        connection.close()
    return building


def _aside(config_dir: Path, clock: Clock) -> str:
    stamp = format_time(clock.now()).replace("-", "").replace(":", "").replace("T", "-")
    name, turn = f"{ASIDE}{stamp}", 1
    while (config_dir / name).exists():
        turn += 1
        name = f"{ASIDE}{stamp}-{turn}"
    return name


def _swap(config_dir: Path, building: Path, clock: Clock) -> str:
    """Move the current data aside and the new data in. Returns where the old data is."""
    pending = config_dir / PENDING
    if pending.exists():
        said = json.loads(pending.read_text("utf-8"))
        aside, names = config_dir / str(said["aside"]), list(said["names"])
    else:
        aside = config_dir / _aside(config_dir, clock)
        names = [name for name in LIVE if (config_dir / name).exists()]
        write_private(pending, json.dumps({"aside": aside.name, "names": names}).encode())
    aside.mkdir(exist_ok=True)
    for name in LIVE:
        live = config_dir / name
        if not live.exists():
            continue
        if name in names and not (aside / name).exists():
            live.rename(aside / name)
        else:  # new data that a run which was cut off had begun to put in
            live.unlink(missing_ok=True)
    for name in NEW:
        (building / name).rename(config_dir / name)
    pending.unlink()
    shutil.rmtree(building)
    (config_dir / STATUS).unlink(missing_ok=True)
    return aside.name


def restore(config_dir: Path, which: str, clock: Clock) -> str:
    """Restore ``latest``, ``before-upgrade`` or a named backup. Returns what to tell."""
    try:
        running.hold(config_dir)  # until this process ends
    except running.InUse:
        raise Refused("Tiebreaker is still running. Stop it first") from None
    except OSError:
        raise Refused(f"{config_dir} cannot be written") from None
    backups = Backups(config_dir, clock, UTC, "UTC")
    try:
        backup = _find(backups, which)
        building = _build(config_dir, backups, backup)
    except (OSError, ValueError, sqlite3.Error) as error:
        shutil.rmtree(config_dir / BUILDING, ignore_errors=True)
        raise Refused(f"The backup could not be prepared ({type(error).__name__})") from error
    except Refused:
        shutil.rmtree(config_dir / BUILDING, ignore_errors=True)
        raise
    aside = _swap(config_dir, building, clock)
    return (
        f"Restored {backup.name}: {backup.counts.get('plays', 0)} plays and"
        f" {backup.counts.get('games', 0)} games, as they were on"
        f" {format_time(backup.made_at)}.\n"
        f"The data from before the restore is in {config_dir / aside}.\n"
        "Everyone has to sign in again, and each phone makes a new copy."
    )
