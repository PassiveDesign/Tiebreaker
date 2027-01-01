"""Write what a plan holds, inside the caller's transaction. An import never deletes."""

import json
import sqlite3
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from tiebreaker import store
from tiebreaker.bgstats import sheets
from tiebreaker.bgstats.plan import (
    KINDS,
    SOURCE,
    Item,
    Plan,
    expansion_values,
    object_values,
    play_values,
    seat_values,
)
from tiebreaker.bgstats.read import Export, Game, Place, Play, Player
from tiebreaker.clock import format_time
from tiebreaker.ids import canonical_id
from tiebreaker.recorder import EntityType, record


class Refused(ValueError):
    """What was asked for cannot be done. The code is ``bad_login`` or ``bad_selection``."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class Result:
    import_id: str | None  # None when there was nothing to do
    added: Mapping[str, int]
    changed: Mapping[str, int]


def _logins_to_set(
    connection: sqlite3.Connection, export: Export, plan: Plan, logins: Mapping[str, str]
) -> list[tuple[str, str]]:
    """The (user, player uuid) pairs not yet in place, once every pair has been checked."""
    players = {player.uuid: player for player in export.players}
    chosen = [uuid.lower() for uuid in logins.values()]
    if len(chosen) != len(set(chosen)):
        raise Refused("bad_login")
    entities = [plan.items[("player", uuid)].entity_id for uuid in chosen if uuid in players]
    if len(entities) != len(set(entities)):
        raise Refused("bad_login")  # two of the file's players are one here
    wanted = []
    for user_id, uuid in zip(logins, chosen, strict=True):
        player = players.get(uuid)
        user = connection.execute("SELECT 1 FROM users WHERE id = ?", (user_id,)).fetchone()
        if user is None or player is None or player.is_anonymous:
            raise Refused("bad_login")
        item = plan.items[("player", uuid)]
        if item.state == "deleted_here":
            raise Refused("bad_login")
        paired = connection.execute(
            "SELECT id FROM players WHERE user_id = ?", (user_id,)
        ).fetchone()
        current = connection.execute(
            "SELECT user_id, is_anonymous FROM players WHERE id = ?", (item.entity_id,)
        ).fetchone()
        if paired is not None and paired["id"] != item.entity_id:
            raise Refused("bad_login")
        if current is not None:
            if current["is_anonymous"] or current["user_id"] not in (None, user_id):
                raise Refused("bad_login")
            if current["user_id"] == user_id:
                continue
        wanted.append((user_id, uuid))
    return wanted


class _Writer:
    def __init__(
        self,
        connection: sqlite3.Connection,
        plan: Plan,
        *,
        actor_id: str,
        now: datetime,
    ) -> None:
        self.connection = connection
        self.plan = plan
        self.actor_id = actor_id
        self.now = now
        self.stamp = format_time(now)
        self.import_id = canonical_id(None)

    def record(
        self,
        entity_type: EntityType,
        before: Mapping[str, Any] | None,
        after: Mapping[str, Any],
    ) -> None:
        record(
            self.connection,
            actor_id=self.actor_id,
            at=self.now,
            entity_type=entity_type,
            entity_id=after["id"],
            version=after["version"],
            action="create" if before is None else "update",
            before=before,
            after=after,
            import_id=self.import_id,
        )

    def link(self, item: Item, version: int) -> None:
        self.connection.execute(
            "INSERT INTO import_links (source, kind, source_uuid, entity_id, content_digest,"
            " entity_version, import_id) VALUES (?, ?, ?, ?, ?, ?, ?)"
            " ON CONFLICT (source, kind, source_uuid) DO UPDATE SET"
            " content_digest = excluded.content_digest,"
            " entity_version = excluded.entity_version, import_id = excluded.import_id",
            (
                SOURCE,
                item.kind,
                item.uuid,
                item.entity_id,
                item.digest,
                version,
                self.import_id,
            ),
        )

    def object(self, item: Item, found: Game | Player | Place) -> None:
        kind: EntityType = item.kind  # type: ignore[assignment]
        values = object_values(found)
        if item.state == "new":
            after = store.add(self.connection, item.kind, item.entity_id, values, self.stamp)
            self.record(kind, None, after)
        else:
            if values.get("is_anonymous"):
                current = store.get(self.connection, item.kind, item.entity_id)
                if current["user_id"] is not None:
                    raise Refused("bad_selection")
            before, after = store.change(
                self.connection, item.kind, item.entity_id, values, self.stamp
            )
            self.record(kind, before, after)
        self.link(item, after["version"])

    def pair(self, user_id: str, item: Item) -> None:
        before, after = store.change(
            self.connection, "player", item.entity_id, {"user_id": user_id}, self.stamp
        )
        self.record("player", before, after)
        # Pairing is not an edit of what the file holds.
        self.connection.execute(
            "UPDATE import_links SET entity_version = ?"
            " WHERE kind = 'player' AND entity_id = ? AND entity_version = ?",
            (after["version"], item.entity_id, before["version"]),
        )

    def sheets(self, plays: Iterable[Play]) -> dict[str, str]:
        """Find or make the sheet of each play; the version each play was played with."""
        # In order of first use, which also numbers them.
        ordered = sorted(
            (play for play in plays if play.uuid in self.plan.sheets),
            key=lambda play: (play.played_on, play.entered_at or play.played_at or "", play.uuid),
        )
        latest: dict[str, str] = {}  # game -> layout of its most recent play
        first: dict[tuple[str, str], sheets.Sheet] = {}
        for play in ordered:
            game_id = self.plan.items[("game", play.game)].entity_id
            sheet = self.plan.sheets[play.uuid]
            latest[game_id] = sheet.layout_hash
            first.setdefault((game_id, sheet.layout_hash), sheet)

        versions: dict[tuple[str, str], str] = {}
        for (game_id, layout_hash), sheet in first.items():
            no_usual = (
                self.connection.execute(
                    "SELECT 1 FROM sheets WHERE game_id = ? AND is_usual = 1"
                    " AND deleted_at IS NULL",
                    (game_id,),
                ).fetchone()
                is None
            )
            usual = no_usual and latest[game_id] == layout_hash
            found = store.find_sheet(self.connection, game_id, layout_hash)
            if found is not None:
                sheet_id, version_id = found
                if usual:
                    before, after = store.make_usual(self.connection, sheet_id, self.stamp)
                    self.record("sheet", before, after)
            else:
                version_id = canonical_id(None)
                number = self.connection.execute(
                    "SELECT COUNT(*) FROM sheets WHERE game_id = ?", (game_id,)
                ).fetchone()[0]
                after = store.add_sheet(
                    self.connection,
                    sheet_id=canonical_id(None),
                    version_id=version_id,
                    game_id=game_id,
                    name=f"Sheet {number + 1}",
                    is_usual=usual,
                    layout=sheet.layout_text,
                    layout_hash=layout_hash,
                    stamp=self.stamp,
                )
                self.record("sheet", None, after)
            versions[(game_id, layout_hash)] = version_id

        return {
            play.uuid: versions[
                (
                    self.plan.items[("game", play.game)].entity_id,
                    self.plan.sheets[play.uuid].layout_hash,
                )
            ]
            for play in ordered
        }

    def play(self, item: Item, play: Play, sheet_version_id: str | None) -> None:
        sheet = self.plan.sheets.get(play.uuid)
        values = play_values(self.plan.items, play) | {
            "sheet_version_id": sheet_version_id,
            "sheet_repeats": json.dumps(sheet.repeats, sort_keys=True)
            if sheet is not None and sheet.repeats
            else None,
        }
        before = None
        if item.state == "new":
            store.add_play(self.connection, item.entity_id, values, self.stamp)
        else:
            before = store.play(self.connection, item.entity_id)
            store.change_play(self.connection, item.entity_id, values, self.stamp)

        seat_ids = []
        for seat in seat_values(self.plan.items, play):
            seat_ids.append(canonical_id(None))
            store.add_seat(self.connection, seat_ids[-1], item.entity_id, seat)
        for game_id, bgg_play_id in expansion_values(self.plan.items, play):
            store.add_expansion(self.connection, item.entity_id, game_id, bgg_play_id)
        if sheet is not None:
            for cell, owner in zip(sheet.cells, sheets.owners(sheet, play.entries), strict=True):
                store.add_cell(
                    self.connection,
                    canonical_id(None),
                    item.entity_id,
                    {
                        "play_player_id": None if owner is None else seat_ids[owner],
                        "source_key": cell.key if owner is None else None,
                        "cell": cell.address,
                        "value_text": cell.score.text,
                        "value_total": cell.score.total,
                    },
                )
        store.keep_original(self.connection, item.entity_id, play.original)

        after = store.play(self.connection, item.entity_id)
        self.record("play", before, after)
        self.link(item, after["version"])


def write(
    connection: sqlite3.Connection,
    export: Export,
    plan: Plan,
    *,
    actor_id: str,
    now: datetime,
    logins: Mapping[str, str],
    changes: Iterable[tuple[str, str]],
) -> Result:
    """Add what is new, apply the approved changes and pair the logins.

    ``logins`` maps a user id to a player's uuid; ``changes`` names (kind, uuid) of the plan.
    """
    approved = {(kind, uuid.lower()) for kind, uuid in changes}
    if not approved <= {(change.kind, change.uuid) for change in plan.changed}:
        raise Refused("bad_selection")
    pairs = _logins_to_set(connection, export, plan, logins)
    wanted = {
        key
        for key, item in plan.items.items()
        if item.state == "new" or (item.state == "changed" and key in approved)
    }
    added = dict.fromkeys(KINDS, 0)
    changed = dict.fromkeys(KINDS, 0)
    for key in wanted:
        (added if plan.items[key].state == "new" else changed)[key[0]] += 1
    if not wanted and not pairs:
        return Result(None, added, changed)

    writer = _Writer(connection, plan, actor_id=actor_id, now=now)
    connection.execute(
        "INSERT INTO imports (id, at, user_id, source, source_version, file_digest, counts)"
        " VALUES (?, ?, ?, ?, ?, ?, ?)",
        (
            writer.import_id,
            writer.stamp,
            actor_id,
            SOURCE,
            export.app_version,
            export.text_digest,
            json.dumps({"added": added, "changed": changed}),
        ),
    )
    objects: tuple[tuple[str, Iterable[Game | Player | Place]], ...] = (
        ("game", export.games),
        ("place", export.places),
        ("player", export.players),
    )
    for kind, found in objects:
        for thing in found:
            if (kind, thing.uuid) in wanted:
                writer.object(plan.items[(kind, thing.uuid)], thing)
    for user_id, uuid in pairs:
        writer.pair(user_id, plan.items[("player", uuid)])
    plays = [play for play in export.plays if ("play", play.uuid) in wanted]
    versions = writer.sheets(plays)
    for play in plays:
        writer.play(plan.items[("play", play.uuid)], play, versions.get(play.uuid))
    return Result(writer.import_id, added, changed)
