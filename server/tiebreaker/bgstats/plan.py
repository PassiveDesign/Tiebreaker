"""Compare an export with what is here. It only reads.

The preview is this plan, and the import makes it again inside its write transaction. The
``digest`` says whether both saw the same file and the same records.
"""

import hashlib
import sqlite3
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, replace
from itertools import combinations
from typing import Any

from tiebreaker import store
from tiebreaker.bgstats import sheets
from tiebreaker.bgstats.read import (
    DIGEST_FORMAT,
    PLAY_DIGEST_FORMAT,
    Export,
    Game,
    Odd,
    Place,
    Play,
    Player,
    content_digest,
)
from tiebreaker.ids import canonical_id

SOURCE = "bgstats"
KINDS = ("game", "player", "place", "play")
STATES = ("new", "same", "changed", "deleted_here", "unusable")
LONG_MINUTES = 24 * 60
_DELETED_KINDS = {"Game": "game", "Player": "player", "Location": "place", "Play": "play"}


@dataclass(frozen=True)
class Item:
    """One object of the file, and the record it is or would become."""

    kind: str
    uuid: str
    state: str  # "new", "same", "changed" or "deleted_here"
    entity_id: str
    version: int  # of the record here; 0 when there is none
    digest: str  # of what the file holds


@dataclass(frozen=True)
class Change:
    kind: str
    uuid: str
    entity_id: str
    fields: Mapping[str, Mapping[str, Any]]  # name -> {"old", "new"}
    edited_here: bool


@dataclass(frozen=True)
class Plan:
    items: Mapping[tuple[str, str], Item]
    changed: tuple[Change, ...]
    sheets: Mapping[str, sheets.Sheet]  # by play uuid
    likely_duplicates: tuple[dict[str, Any], ...]
    long_durations: tuple[dict[str, Any], ...]
    unknown_players: tuple[dict[str, Any], ...]
    without_winner: tuple[dict[str, Any], ...]
    ignored: tuple[dict[str, Any], ...]
    odd: tuple[Odd, ...]
    left_out: Mapping[str, int]
    deleted_objects: Mapping[str, Mapping[str, int]]  # type -> {"total", "here"}
    unusable: Mapping[str, int]
    digest: str

    def counts(self) -> dict[str, dict[str, int]]:
        counts = {kind: dict.fromkeys(STATES, 0) for kind in KINDS}
        for item in self.items.values():
            counts[item.kind][item.state] += 1
        for kind, number in self.unusable.items():
            counts[kind]["unusable"] = number
        return counts

    def id_of(self, kind: str, uuid: str | None) -> str | None:
        return None if uuid is None else self.items[(kind, uuid)].entity_id


def object_values(found: Game | Player | Place) -> dict[str, Any]:
    return found.content()


def seat_values(items: Mapping[tuple[str, str], Item], play: Play) -> list[dict[str, Any]]:
    return [
        {
            "position": position,
            "player_id": None
            if entry.player is None
            else items[("player", entry.player)].entity_id,
            "name": entry.name_on_play,
            "score_text": entry.score.text,
            "score_total": entry.score.total,
            "winner": entry.winner,
            "rank": entry.rank,
            "new_to_game": entry.new_to_game,
            "start_player": entry.start_player,
            "seat_order": entry.seat_order,
            "start_position": entry.start_position,
            "role": entry.role,
            "team": entry.team,
            "team_role": entry.team_role,
        }
        for position, entry in enumerate(play.entries)
    ]


def play_values(items: Mapping[tuple[str, str], Item], play: Play) -> dict[str, Any]:
    """The columns of a play that come from the file, but for the sheet."""
    return {
        "game_id": items[("game", play.game)].entity_id,
        "place_id": None if play.place is None else items[("place", play.place)].entity_id,
        "played_on": play.played_on,
        "played_at": play.played_at,
        "entered_at": play.entered_at,
        "duration_minutes": play.duration_minutes,
        "rounds": play.rounds,
        "board": play.board,
        "comments": play.comments,
        "ignored": play.ignored,
        "manual_winner": play.manual_winner,
        "uses_teams": play.uses_teams,
        "online": play.online,
        "scoring_setting": play.scoring_setting,
        "bgg_play_id": play.bgg_play_id,
    }


def _cells(sheet: sheets.Sheet | None, play: Play) -> list[tuple[sheets.Cell, int | None]]:
    if sheet is None:
        return []
    return list(zip(sheet.cells, sheets.owners(sheet, play.entries), strict=True))


def _cell_list(sheet: sheets.Sheet | None, play: Play) -> list[list[Any]]:
    """The cells as they are compared: where, whose, and what was typed."""
    return sorted(
        [cell.address, str(cell.key if owner is None else owner), cell.score.text]
        for cell, owner in _cells(sheet, play)
    )


def play_content(play: Play, sheet: sheets.Sheet | None) -> dict[str, Any]:
    """What a play holds, without what only says how the file wrote it down."""
    content = play.content()
    content["players"] = [
        {name: value for name, value in entry.items() if name != "score_uuid"}
        for entry in content["players"]
    ]
    content["expansions"] = sorted(content["expansions"], key=repr)
    content["sheet"] = None if sheet is None else sheet.layout_hash
    content["cells"] = _cell_list(sheet, play)
    return content


def expansion_values(
    items: Mapping[tuple[str, str], Item], play: Play
) -> list[tuple[str, int | None]]:
    """The expansions of a play, each once and never the game: records may have been joined."""
    game = items[("game", play.game)].entity_id
    found: dict[str, int | None] = {}
    for uuid, bgg_id in play.expansions:
        entity_id = items[("game", uuid)].entity_id
        if entity_id != game:
            found.setdefault(entity_id, bgg_id)
    return list(found.items())


def _comparable_file(
    items: Mapping[tuple[str, str], Item], play: Play, sheet: sheets.Sheet | None
) -> dict[str, Any]:
    return {
        **play_values(items, play),
        "sheet": None if sheet is None else sheet.layout_hash,
        "players": [
            {name: store.plain(name, value) for name, value in seat.items()}
            for seat in seat_values(items, play)
        ],
        "expansions": sorted(list(item) for item in expansion_values(items, play)),
        "cells": _cell_list(sheet, play),
    }


def _comparable_record(connection: sqlite3.Connection, play_id: str) -> dict[str, Any]:
    form = store.play(connection, play_id)
    layout = connection.execute(
        "SELECT layout_hash FROM sheet_versions WHERE id = ?", (form["sheet_version_id"],)
    ).fetchone()
    positions = {seat["id"]: seat["position"] for seat in form["players"]}
    return {
        **{name: form[name] for name in store.PLAY_FIELDS},
        "sheet": layout[0] if layout else None,
        "players": [{name: seat[name] for name in store.SEAT_FIELDS} for seat in form["players"]],
        "expansions": [[item["game_id"], item["bgg_play_id"]] for item in form["expansions"]],
        "cells": sorted(
            [
                cell["cell"],
                str(positions.get(cell["play_player_id"], cell["source_key"])),
                cell["value_text"],
            ]
            for cell in form["cells"]
        ),
    }


def _differences(old: Mapping[str, Any], new: Mapping[str, Any]) -> dict[str, dict[str, Any]]:
    return {
        name: {"old": old.get(name), "new": value}
        for name, value in new.items()
        if old.get(name) != value
    }


def _records(connection: sqlite3.Connection) -> dict[tuple[str, str], sqlite3.Row]:
    """Each link with the version of its record, and whether that was deleted here."""
    found: dict[tuple[str, str], sqlite3.Row] = {}
    for kind, table in (*store.TABLES.items(), ("play", "plays")):
        # A purged play leaves its link behind, and counts as deleted here.
        rows = connection.execute(
            "SELECT l.source_uuid, l.entity_id, l.content_digest, l.entity_version,"  # noqa: S608
            " l.joined, CASE WHEN r.id IS NULL THEN l.entity_version ELSE r.version END AS version,"
            " CASE WHEN r.id IS NULL THEN 'purged' ELSE r.deleted_at END AS deleted_at"
            f" FROM import_links l LEFT JOIN {table} r ON r.id = l.entity_id"
            " WHERE l.source = ? AND l.kind = ?",
            (SOURCE, kind),
        ).fetchall()
        found.update({(kind, row["source_uuid"]): row for row in rows})
    return found


def play_key(
    game_id: str, day: str, seats: Iterable[tuple[str | None, float | None]]
) -> tuple[Any, ...] | None:
    """What makes two plays look like one. ``None`` when nobody has a score."""
    listed = list(seats)
    if all(total is None for _, total in listed):
        return None
    return (game_id, day, tuple(sorted(listed, key=repr)))


def _duplicates(
    connection: sqlite3.Connection, export: Export, items: Mapping[tuple[str, str], Item]
) -> tuple[dict[str, Any], ...]:
    """Pairs of plays that look the same, in the file or between the file and what is here."""
    names = {game.uuid: game.name for game in export.games}
    groups: dict[tuple[Any, ...], list[tuple[str | None, str]]] = {}
    linked = set()
    for play in export.plays:
        item = items[("play", play.uuid)]
        linked.add(item.entity_id)
        key = play_key(
            items[("game", play.game)].entity_id,
            play.played_on,
            ((seat["player_id"], seat["score_total"]) for seat in seat_values(items, play)),
        )
        if key is not None:
            groups.setdefault(key, []).append((play.uuid, names[play.game]))

    # Only plays on a day the file has can match.
    days = {play.played_on for play in export.plays}
    here: dict[str, tuple[sqlite3.Row, list[tuple[str | None, float | None]]]] = {}
    for row in connection.execute(
        "SELECT p.id, p.game_id, p.played_on, g.name, s.player_id, s.score_total"
        " FROM plays p JOIN games g ON g.id = p.game_id"
        " JOIN play_players s ON s.play_id = p.id WHERE p.deleted_at IS NULL ORDER BY p.id"
    ):
        if row["id"] not in linked and row["played_on"] in days:
            here.setdefault(row["id"], (row, []))[1].append((row["player_id"], row["score_total"]))
    for row, seats in here.values():
        key = play_key(row["game_id"], row["played_on"], seats)
        if key in groups:
            groups[key].append((None, row["name"]))

    return tuple(
        {"played_on": key[1], "game": first[1], "plays": [first[0], second[0]]}
        for key, plays in groups.items()
        for first, second in combinations(plays, 2)
    )


def plan(connection: sqlite3.Connection, export: Export) -> Plan:
    records = _records(connection)
    items: dict[tuple[str, str], Item] = {}

    odd = list(export.odd)
    found_sheets: dict[str, sheets.Sheet] = {}
    for play in export.plays:
        try:
            sheet = sheets.read_sheet(play.sheet)
        except sheets.BadSheet:
            odd.append(Odd("bad_sheet", "play", play.uuid))
            continue
        if sheet is None:
            continue
        found_sheets[play.uuid] = sheet
        if None in sheets.owners(sheet, play.entries):
            odd.append(Odd("unmatched_cells", "play", play.uuid))
        if sheets.differs(sheet, play.entries):
            odd.append(Odd("sheet_differs", "play", play.uuid))

    def place_item(
        kind: str,
        uuid: str,
        content: Mapping[str, Any],
        *,
        form: str = DIGEST_FORMAT,
        older: Mapping[str, Any] | None = None,
    ) -> None:
        digest = content_digest(content, form)
        row = records.get((kind, uuid))
        if row is None:
            items[(kind, uuid)] = Item(kind, uuid, "new", canonical_id(None), 0, digest)
            return
        if row["deleted_at"] is not None:
            state = "deleted_here"
        else:
            # A link written before plays had their own form is compared the way it was made.
            stored = row["content_digest"]
            now = digest
            if older is not None and stored.startswith(DIGEST_FORMAT):
                now = content_digest(older, DIGEST_FORMAT)
            # What a joined record is called in the file says nothing about the one kept.
            state = "same" if row["joined"] or stored == now else "changed"
        items[(kind, uuid)] = Item(kind, uuid, state, row["entity_id"], row["version"], digest)

    for game in export.games:
        place_item("game", game.uuid, game.content())
    for player in export.players:
        place_item("player", player.uuid, player.content())
    for place in export.places:
        place_item("place", place.uuid, place.content())
    for play in export.plays:
        place_item(
            "play",
            play.uuid,
            play_content(play, found_sheets.get(play.uuid)),
            form=PLAY_DIGEST_FORMAT,
            older=play.content(),
        )

    changed: list[Change] = []
    objects: dict[tuple[str, str], Game | Player | Place] = {}
    objects.update({("game", game.uuid): game for game in export.games})
    objects.update({("player", player.uuid): player for player in export.players})
    objects.update({("place", place.uuid): place for place in export.places})
    plays = {play.uuid: play for play in export.plays}
    for (kind, uuid), item in list(items.items()):
        if item.state != "changed":
            continue
        if kind == "play":
            old = _comparable_record(connection, item.entity_id)
            new = _comparable_file(items, plays[uuid], found_sheets.get(uuid))
            # The sheet's version id is this database's own; its layout is what is compared.
            del old["sheet_version_id"], old["winner_note"]
        else:
            old = store.get(connection, kind, item.entity_id)
            new = object_values(objects[(kind, uuid)])
        differences = _differences(old, new)
        if not differences:
            # The file writes it another way, or the same edit was made here: nothing to offer.
            items[(kind, uuid)] = replace(item, state="same")
            continue
        link = records[(kind, uuid)]
        changed.append(
            Change(
                kind,
                uuid,
                item.entity_id,
                differences,
                edited_here=item.version > link["entity_version"],
            )
        )

    names = {game.uuid: game for game in export.games}
    nameless = {player.uuid for player in export.players if player.is_anonymous}

    def listed(play: Play, **more: Any) -> dict[str, Any]:
        return {
            "uuid": play.uuid,
            "played_on": play.played_on,
            "game": names[play.game].name,
            **more,
        }

    deleted: dict[str, dict[str, int]] = {}
    for kind_name, uuid in export.deleted_objects:
        counted = deleted.setdefault(kind_name, {"total": 0, "here": 0})
        counted["total"] += 1
        row = records.get((_DELETED_KINDS.get(kind_name, ""), uuid))
        counted["here"] += row is not None and row["deleted_at"] is None

    digest = hashlib.sha256(export.text_digest.encode())
    for kind, uuid in sorted(items):
        item = items[(kind, uuid)]
        digest.update(f"\n{kind} {uuid} {item.state} {item.version}".encode())

    return Plan(
        items=items,
        changed=tuple(changed),
        sheets=found_sheets,
        likely_duplicates=_duplicates(connection, export, items),
        long_durations=tuple(
            listed(play, duration_minutes=play.duration_minutes)
            for play in export.plays
            if (play.duration_minutes or 0) > LONG_MINUTES
        ),
        unknown_players=tuple(
            listed(play, seats=seats)
            for play in export.plays
            if (
                seats := sum(
                    entry.player is None or entry.player in nameless for entry in play.entries
                )
            )
        ),
        without_winner=tuple(
            listed(play, cooperative=names[play.game].cooperative)
            for play in export.plays
            if not any(entry.winner for entry in play.entries)
        ),
        ignored=tuple(listed(play) for play in export.plays if play.ignored),
        odd=tuple(odd),
        left_out=dict(export.left_out),
        deleted_objects=deleted,
        unusable=export.unusable(),
        digest=digest.hexdigest(),
    )
