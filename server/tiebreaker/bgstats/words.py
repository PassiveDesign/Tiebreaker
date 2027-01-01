"""What the preview offers, in words: names instead of ids, and no inner shapes."""

import sqlite3
from collections.abc import Mapping
from typing import Any

from tiebreaker import scores, store
from tiebreaker.bgstats.plan import Change, Plan
from tiebreaker.bgstats.read import Export
from tiebreaker.listing import NOBODY

_FIELDS = {
    "name": "Name",
    "is_anonymous": "Nameless",
    "bgg_id": "BoardGameGeek id",
    "bgg_name": "BoardGameGeek name",
    "bgg_year": "Year",
    "cooperative": "Co-operative",
    "highest_wins": "Highest wins",
    "no_points": "No points",
    "uses_teams": "Teams",
    "is_base_game": "Base game",
    "is_expansion": "Expansion",
    "min_players": "Fewest players",
    "max_players": "Most players",
    "min_minutes": "Shortest time",
    "max_minutes": "Longest time",
    "game_id": "Game",
    "place_id": "Place",
    "played_on": "Day",
    "played_at": "Time",
    "entered_at": "Entered",
    "duration_minutes": "Minutes",
    "rounds": "Rounds",
    "board": "Board",
    "comments": "Notes",
    "ignored": "Ignored",
    "manual_winner": "Winner chosen by hand",
    "online": "Played online",
    "scoring_setting": "Scoring setting",
    "bgg_play_id": "BoardGameGeek play id",
    "sheet": "Score sheet",
    "players": "People",
    "expansions": "Expansions",
    "cells": "Score sheet cells",
}


class Words:
    def __init__(self, connection: sqlite3.Connection, export: Export, plan: Plan) -> None:
        # What is here, and then what the file would add.
        self.names: dict[str, str] = {}
        for table in store.TABLES.values():
            self.names.update(
                connection.execute(f"SELECT id, name FROM {table}").fetchall()  # noqa: S608
            )
        self.file: dict[tuple[str, str], str] = {}
        for kind, found in (
            ("game", export.games),
            ("player", export.players),
            ("place", export.places),
        ):
            for thing in found:
                self.file[(kind, thing.uuid)] = thing.name
                self.names.setdefault(plan.items[(kind, thing.uuid)].entity_id, thing.name)
        games = {game.uuid: game.name for game in export.games}
        for play in export.plays:
            self.file[("play", play.uuid)] = f"{games[play.game]}, {play.played_on}"

    def label(self, kind: str, uuid: str | None) -> str:
        return self.file.get((kind, uuid or ""), f"A {kind}")

    def _name(self, entity_id: str | None) -> str:
        return "nothing" if entity_id is None else self.names.get(entity_id, "another")

    def _seat(self, seat: Mapping[str, Any]) -> str:
        player = seat["player_id"]
        who = seat["name"] or (NOBODY if player is None else self._name(player))
        score = scores.parse(seat["score_text"])
        total = score.total
        shown = score.text
        if total is not None:
            shown = str(int(total)) if total.is_integer() else str(total)
        words = who if shown is None else f"{who} {shown}"
        for extra in (
            "won" if seat["winner"] else None,
            f"team {seat['team']}" if seat["team"] else None,
            seat["role"],
        ):
            if extra:
                words += f", {extra}"
        return words

    def value(self, field: str, value: Any) -> str:
        if field == "sheet":
            return "none" if value is None else "a layout"
        if field == "cells":
            return f"{len(value or [])} filled in"
        if value is None or value == "":
            return "nothing"
        if isinstance(value, bool):
            return "yes" if value else "no"
        if field in ("game_id", "place_id"):
            return self._name(value)
        if field == "players":
            return "; ".join(self._seat(seat) for seat in value)
        if field == "expansions":
            return ", ".join(self._name(item[0]) for item in value) or "none"
        return str(value)

    def shown(self, change: Change) -> list[dict[str, str]]:
        found = []
        for field, values in change.fields.items():
            old, new = (self.value(field, values[side]) for side in ("old", "new"))
            if field == "sheet" and values["old"] is not None and values["new"] is not None:
                new = "another layout"
            found.append({"field": _FIELDS.get(field, field), "old": old, "new": new})
        return found
