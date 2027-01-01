"""Adding, renaming and joining games, players and places.

Joining moves everything that names one record to another, in the caller's transaction. The
record left behind is marked deleted and says where it went. A join cannot be undone.
"""

import json
import sqlite3
from datetime import datetime
from typing import Any

from tiebreaker import layout, store
from tiebreaker.clock import format_time
from tiebreaker.errors import api_error
from tiebreaker.ids import canonical_id
from tiebreaker.recorder import Action, EntityType, record

_BGG = ("bgg_id", "bgg_name", "bgg_year")


class Writer:
    """One person's write: every change goes into the feed and the history."""

    def __init__(self, connection: sqlite3.Connection, actor_id: str, now: datetime) -> None:
        self.connection = connection
        self.actor_id = actor_id
        self.now = now
        self.stamp = format_time(now)

    def record(
        self,
        entity_type: EntityType,
        before: store.Form | None,
        after: store.Form,
        action: Action = "update",
    ) -> None:
        record(
            self.connection,
            actor_id=self.actor_id,
            at=self.now,
            entity_type=entity_type,
            entity_id=after["id"],
            version=after["version"],
            action=action,
            before=before,
            after=after,
        )

    def change(
        self, kind: EntityType, entity_id: str, values: dict[str, Any]
    ) -> tuple[store.Form, store.Form]:
        before, after = store.change(self.connection, kind, entity_id, values, self.stamp)
        self.record(kind, before, after)
        return before, after


def live(
    connection: sqlite3.Connection, kind: str, entity_id: str, *, status: int = 404
) -> store.Form:
    table = store.TABLES[kind]
    if not connection.execute(
        f"SELECT 1 FROM {table} WHERE id = ? AND deleted_at IS NULL",  # noqa: S608
        (entity_id,),
    ).fetchone():
        code = "not_found" if status == 404 else "unknown_id"
        raise api_error(status, code, "Something named there does not exist")
    return store.get(connection, kind, entity_id)


def _ids(connection: sqlite3.Connection, sql: str, *values: str) -> list[str]:
    return [row[0] for row in connection.execute(sql, values).fetchall()]


def _plays_naming(connection: sqlite3.Connection, kind: str, entity_id: str) -> list[str]:
    """Every play that names the record, binned ones too."""
    if kind == "game":
        return _ids(
            connection,
            "SELECT id FROM plays WHERE game_id = ?"
            " UNION SELECT play_id FROM play_expansions WHERE game_id = ?",
            entity_id,
            entity_id,
        )
    if kind == "player":
        return _ids(
            connection, "SELECT DISTINCT play_id FROM play_players WHERE player_id = ?", entity_id
        )
    return _ids(connection, "SELECT id FROM plays WHERE place_id = ?", entity_id)


def effect(connection: sqlite3.Connection, kind: str, from_id: str, into_id: str) -> dict[str, Any]:
    """What joining would do. Nothing is written."""
    if from_id == into_id:
        raise api_error(422, "same_record", "Choose another to join with")
    source = live(connection, kind, from_id)
    target = live(connection, kind, into_id, status=422)
    found: dict[str, Any] = {
        "from": source,
        "into": target,
        "plays": len(_plays_naming(connection, kind, from_id)),
        "as_expansion": 0,
        "own_expansion": 0,
        "sheets": 0,
        "same_play": 0,
        "two_logins": False,
    }
    nameless = False
    if kind == "game":
        found["as_expansion"] = len(
            _ids(connection, "SELECT play_id FROM play_expansions WHERE game_id = ?", from_id)
        )
        found["own_expansion"] = len(
            _ids(
                connection,
                "SELECT p.id FROM plays p JOIN play_expansions e ON e.play_id = p.id"
                " WHERE (p.game_id = ? AND e.game_id = ?) OR (p.game_id = ? AND e.game_id = ?)",
                from_id,
                into_id,
                into_id,
                from_id,
            )
        )
        found["sheets"] = len(
            _ids(
                connection,
                "SELECT id FROM sheets WHERE game_id = ? AND deleted_at IS NULL",
                from_id,
            )
        )
    if kind == "player":
        found["same_play"] = len(
            set(_plays_naming(connection, kind, from_id))
            & set(_plays_naming(connection, kind, into_id))
        )
        found["two_logins"] = source["user_id"] is not None and target["user_id"] is not None
        nameless = source["is_anonymous"] or target["is_anonymous"]
    found["can_join"] = not (found["same_play"] or found["two_logins"] or nameless)
    return found


def _repoint_game(connection: sqlite3.Connection, play_id: str, from_id: str, into_id: str) -> None:
    connection.execute(
        "UPDATE plays SET game_id = ? WHERE id = ? AND game_id = ?", (into_id, play_id, from_id)
    )
    # A game is never its own expansion.
    connection.execute(
        "DELETE FROM play_expansions WHERE play_id = ?1 AND game_id IN (?2, ?3)"
        " AND (SELECT game_id FROM plays WHERE id = ?1) = ?3",
        (play_id, from_id, into_id),
    )
    connection.execute(
        "DELETE FROM play_expansions WHERE play_id = ?1 AND game_id = ?2 AND EXISTS"
        " (SELECT 1 FROM play_expansions WHERE play_id = ?1 AND game_id = ?3)",
        (play_id, from_id, into_id),
    )
    connection.execute(
        "UPDATE play_expansions SET game_id = ? WHERE play_id = ? AND game_id = ?",
        (into_id, play_id, from_id),
    )


def _move_sheets(writer: Writer, source: store.Form, into_id: str) -> None:
    connection = writer.connection
    usual = connection.execute(
        "SELECT 1 FROM sheets WHERE game_id = ? AND is_usual = 1 AND deleted_at IS NULL",
        (into_id,),
    ).fetchone()
    names = set(
        _ids(
            connection,
            "SELECT name FROM sheets WHERE game_id = ? AND deleted_at IS NULL",
            into_id,
        )
    )
    for sheet_id in _ids(
        connection, "SELECT id FROM sheets WHERE game_id = ? ORDER BY name, id", source["id"]
    ):
        before = store.sheet(connection, sheet_id)
        name = before["name"]
        if name in names:
            name = f"{name} ({source['name']})"
        names.add(name)
        connection.execute(
            "UPDATE sheets SET game_id = ?, name = ?, is_usual = ?, version = version + 1,"
            " updated_at = ? WHERE id = ?",
            (into_id, name, before["is_usual"] and not usual, writer.stamp, sheet_id),
        )
        writer.record("sheet", before, store.sheet(connection, sheet_id))


def _rename_in_sheets(writer: Writer, from_id: str, into_id: str) -> None:
    """A line shown only with the joined-away game is shown with the kept one: in a new version
    of the sheet, so that the plays keep what they had.
    """
    connection = writer.connection
    latest = connection.execute(
        "SELECT v.sheet_id, v.layout FROM sheet_versions v JOIN sheets s ON s.id = v.sheet_id"
        " WHERE s.deleted_at IS NULL AND v.number ="
        " (SELECT MAX(number) FROM sheet_versions WHERE sheet_id = v.sheet_id)"
        " ORDER BY v.sheet_id"
    ).fetchall()
    for sheet_id, text in latest:
        found = json.loads(text)
        named = False
        for section in found["sections"]:
            for row in section["rows"]:
                games = row.get("show_with_games", [])
                if from_id in games:
                    named = True
                    row["show_with_games"] = list(
                        dict.fromkeys(into_id if game == from_id else game for game in games)
                    )
        if not named:
            continue
        before = store.sheet(connection, sheet_id)
        store.add_version(
            connection, sheet_id, canonical_id(None), *layout.text_of(found), writer.stamp
        )
        after = store.change_sheet(connection, sheet_id, {}, writer.stamp)[1]
        writer.record("sheet", before, after)


def _raise_links(
    connection: sqlite3.Connection, kind: str, entity_id: str, old: int, new: int
) -> None:
    """A link that saw the record unedited still does."""
    connection.execute(
        "UPDATE import_links SET entity_version = ?"
        " WHERE kind = ? AND entity_id = ? AND entity_version = ?",
        (new, kind, entity_id, old),
    )


def join(
    writer: Writer, kind: EntityType, from_id: str, into_id: str, version: int, into_version: int
) -> dict[str, Any]:
    connection = writer.connection
    found = effect(connection, kind, from_id, into_id)
    source, target = found["from"], found["into"]
    if source["version"] != version or target["version"] != into_version:
        raise api_error(
            409,
            "stale_version",
            "Someone else changed this first",
            current={"from": source, "into": target},
        )
    if found["same_play"]:
        raise api_error(409, "same_play", "Both are in one play, so they are two people")
    if found["two_logins"]:
        raise api_error(409, "two_logins", "Each of them has a login")
    if not found["can_join"]:
        raise api_error(422, "nameless", "A nameless player cannot be joined")

    plays = _plays_naming(connection, kind, from_id)
    for play_id in plays:
        before = store.play(connection, play_id)
        if kind == "game":
            _repoint_game(connection, play_id, from_id, into_id)
        elif kind == "player":
            connection.execute(
                "UPDATE play_players SET player_id = ? WHERE play_id = ? AND player_id = ?",
                (into_id, play_id, from_id),
            )
        else:
            connection.execute("UPDATE plays SET place_id = ? WHERE id = ?", (into_id, play_id))
        connection.execute(
            "UPDATE plays SET version = version + 1, updated_at = ? WHERE id = ?",
            (writer.stamp, play_id),
        )
        after = store.play(connection, play_id)
        writer.record("play", before, after)
        _raise_links(connection, "play", play_id, before["version"], after["version"])

    values: dict[str, Any] = {}
    leaving: dict[str, Any] = {"merged_into": into_id, "deleted_at": writer.stamp}
    if kind == "game":
        _move_sheets(writer, source, into_id)
        _rename_in_sheets(writer, from_id, into_id)
        if target["bgg_id"] is None and source["bgg_id"] is not None:
            values = {name: source[name] for name in _BGG}
    if kind == "player" and source["user_id"] is not None:
        # A login can be tied once, so it leaves the one before it reaches the other.
        values = {"user_id": source["user_id"]}
        leaving["user_id"] = None

    gone = store.change(connection, kind, from_id, leaving, writer.stamp)[1]
    writer.record(kind, source, gone, "delete")
    if values:
        after = writer.change(kind, into_id, values)[1]
        _raise_links(connection, kind, into_id, target["version"], after["version"])
        target = after
    connection.execute(
        "UPDATE import_links SET entity_id = ?, joined = 1,"
        " entity_version = CASE WHEN entity_version = ? THEN ? ELSE entity_version END"
        " WHERE kind = ? AND entity_id = ?",
        (into_id, source["version"], target["version"], kind, from_id),
    )
    return {"record": target, "plays": len(plays)}
