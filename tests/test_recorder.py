import json
import sqlite3
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest

from tiebreaker.db import Database
from tiebreaker.migrate import migrate
from tiebreaker.recorder import record

AT = datetime(2026, 1, 2, 3, 4, 5, tzinfo=UTC)


@pytest.fixture
def database(tmp_path: Path) -> Database:
    migrate(tmp_path / "a.db")
    database = Database(tmp_path / "a.db")
    with database.write() as connection:
        connection.execute(
            "INSERT INTO users (id, username, display_name, password_hash, created_at, updated_at)"
            " VALUES ('u1', 'one', 'One', 'x', 'now', 'now')"
        )
    return database


def counts(database: Database) -> tuple[int, int, int]:
    with database.read() as connection:
        places, changes, history = (
            connection.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]  # noqa: S608
            for table in ("places", "changes", "history")
        )
    return places, changes, history


def write(
    connection: sqlite3.Connection,
    action: str,
    before: dict[str, Any] | None,
    after: dict[str, Any] | None,
) -> None:
    record(
        connection,
        actor_id="u1",
        at=AT,
        entity_type="place",
        entity_id="l1",
        version=1,
        action=action,  # type: ignore[arg-type]
        before=before,
        after=after,
    )


def test_rollback_removes_all_three_rows(database: Database) -> None:
    with pytest.raises(RuntimeError), database.write() as connection:
        connection.execute(
            "INSERT INTO places (id, name, created_at, updated_at)"
            " VALUES ('l1', 'Shelf', 'now', 'now')"
        )
        write(connection, "create", None, {"id": "l1", "name": "Shelf"})
        raise RuntimeError("stop")
    assert counts(database) == (0, 0, 0)


def test_history_holds_only_changed_fields(database: Database) -> None:
    before = {"name": "Old", "year": 1990, "details": {"label": "A", "discs": 1}}
    after = {"name": "New", "year": 1990, "details": {"label": "B", "discs": 1, "size": "12"}}
    with database.write() as connection:
        write(connection, "update", before, after)
    with database.read() as connection:
        history = connection.execute("SELECT * FROM history").fetchone()
        change = connection.execute("SELECT * FROM changes").fetchone()
    assert history["at"] == "2026-01-02T03:04:05Z"
    assert history["user_id"] == "u1"
    assert json.loads(history["fields"]) == {
        "name": {"old": "Old", "new": "New"},
        "details.label": {"old": "A", "new": "B"},
        "details.size": {"old": None, "new": "12"},
    }
    assert change["op"] == "upsert"
    assert json.loads(change["data"]) == after


def test_delete_has_no_data(database: Database) -> None:
    with database.write() as connection:
        write(connection, "delete", {"name": "Shelf"}, None)
    with database.read() as connection:
        change = connection.execute("SELECT * FROM changes").fetchone()
        fields = connection.execute("SELECT fields FROM history").fetchone()[0]
    assert (change["op"], change["data"]) == ("delete", None)
    assert json.loads(fields) == {"name": {"old": "Shelf", "new": None}}


@pytest.mark.parametrize("key", ["password", "password_hash", "token_hash"])
def test_secret_keys_are_refused(database: Database, key: str) -> None:
    for record_form in ({key: "x"}, {"details": {key: "x"}}):
        with pytest.raises(ValueError, match=key), database.write() as connection:
            write(connection, "create", None, record_form)
    assert counts(database) == (0, 0, 0)


@pytest.mark.parametrize("entity_type", ["sheet", "play"])
def test_new_types_and_restore(database: Database, entity_type: str) -> None:
    deleted = {"id": "x1", "version": 2, "deleted_at": "2026-01-02T03:04:05Z"}
    restored = {"id": "x1", "version": 3, "deleted_at": None}
    with database.write() as connection:
        record(
            connection,
            actor_id="u1",
            at=AT,
            entity_type=entity_type,  # type: ignore[arg-type]
            entity_id="x1",
            version=3,
            action="restore",
            before=deleted,
            after=restored,
        )
    with database.read() as connection:
        change = connection.execute("SELECT * FROM changes").fetchone()
        history = connection.execute("SELECT * FROM history").fetchone()
    assert (change["entity_type"], change["op"]) == (entity_type, "upsert")
    assert json.loads(change["data"]) == restored
    assert history["action"] == "restore"
    assert json.loads(history["fields"])["deleted_at"] == {
        "old": "2026-01-02T03:04:05Z",
        "new": None,
    }


def test_an_import_is_named_and_a_creation_keeps_no_fields(database: Database) -> None:
    with database.write() as connection:
        connection.execute(
            "INSERT INTO imports VALUES ('i1', 'now', 'u1', 'bgstats', NULL, 'd', '{}')"
        )
        for action, before in (("create", None), ("update", {"name": "Old"})):
            record(
                connection,
                actor_id="u1",
                at=AT,
                entity_type="place",
                entity_id="l1",
                version=1,
                action=action,  # type: ignore[arg-type]
                before=before,
                after={"name": "Place One"},
                import_id="i1",
            )
    with database.read() as connection:
        rows = connection.execute("SELECT import_id, fields FROM history ORDER BY id").fetchall()
    assert [row["import_id"] for row in rows] == ["i1", "i1"]
    assert json.loads(rows[0]["fields"]) == {}
    assert json.loads(rows[1]["fields"]) == {"name": {"old": "Old", "new": "Place One"}}
