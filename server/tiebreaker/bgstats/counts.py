"""Figures of an import, to hold against what is known about a file. Counts and days only.

Every figure comes from the database after the import, but for the BowerShelf one, which needs
the file's owned flags. A game counts as owned for it when a copy is owned now
(``statusOwned``); a copy that was owned before does not count.
"""

import json
import re
import sqlite3
from collections import Counter
from collections.abc import Collection
from typing import Any

from tiebreaker import scores
from tiebreaker.bgstats.plan import play_key
from tiebreaker.bgstats.read import Export
from tiebreaker.rules import GameRule, Seat, suggest_winners


def household(export: Export) -> set[str]:
    """The player who made the export, and the named player who shares the most plays with them.

    A tie goes to the one named first in the file. Only the check script guesses this; the app
    asks a person.
    """
    if export.me is None:
        return set()
    named = [
        player.uuid
        for player in export.players
        if not player.is_anonymous and player.uuid != export.me
    ]
    shared: Counter[str] = Counter()
    for play in export.plays:
        seated = {entry.player for entry in play.entries if entry.player}
        if export.me in seated:
            shared.update(seated)
    if not named:
        return {export.me}
    return {export.me, max(named, key=lambda uuid: shared[uuid])}


def _adds_up(layout: dict[str, Any], seats: list[sqlite3.Row], cells: list[sqlite3.Row]) -> bool:
    """Whether every seat that has cells adds up to its score."""
    for seat in seats:
        mine = [cell for cell in cells if cell["play_player_id"] == seat["id"]]
        if not mine:
            continue
        values = []
        for cell in mine:
            section, _, row, _ = (int(part) for part in cell["cell"].split("."))
            negative = layout["sections"][section]["rows"][row]["negative"]
            value = cell["value_total"]
            if value is not None:
                values.append(-abs(value) if negative else value)
        total = round(sum(values), 3) if values else None
        if total != seat["score_total"]:
            return False
    return True


def _by_play(connection: sqlite3.Connection, sql: str) -> dict[str, list[sqlite3.Row]]:
    found: dict[str, list[sqlite3.Row]] = {}
    for row in connection.execute(sql):
        found.setdefault(row["play_id"], []).append(row)
    return found


def count(
    connection: sqlite3.Connection, export: Export, people: Collection[str]
) -> list[tuple[str, str]]:
    """Label and value, in the order of the table they are checked against."""

    def one(sql: str) -> Any:
        return connection.execute(sql).fetchone()[0]

    plays = connection.execute(
        "SELECT p.*, g.cooperative, g.highest_wins, g.no_points, v.layout FROM plays p"
        " JOIN games g ON g.id = p.game_id"
        " LEFT JOIN sheet_versions v ON v.id = p.sheet_version_id WHERE p.deleted_at IS NULL"
    ).fetchall()
    seats = _by_play(connection, "SELECT * FROM play_players ORDER BY position")
    cells = _by_play(connection, "SELECT * FROM score_entries")

    with_values = adds_up = sums = open_ended = no_score = 0
    no_winner = no_winner_coop = not_best = 0
    alike: Counter[tuple[Any, ...]] = Counter()
    for play in plays:
        seated = seats.get(play["id"], [])
        filled = cells.get(play["id"], [])
        if filled:
            with_values += 1
            adds_up += _adds_up(json.loads(play["layout"]), seated, filled)
        parsed = [scores.parse(seat["score_text"]) for seat in seated]
        sums += sum(score.is_sum for score in parsed)
        open_ended += sum(score.open_ended for score in parsed)
        no_score += any(seat["score_text"] is None for seat in seated)
        winners = [position for position, seat in enumerate(seated) if seat["winner"]]
        if not winners:
            no_winner += 1
            no_winner_coop += bool(play["cooperative"])
        else:
            rule = GameRule(
                cooperative=bool(play["cooperative"]),
                highest_wins=bool(play["highest_wins"]),
                no_points=bool(play["no_points"]),
            )
            best = suggest_winners(rule, [Seat(seat["score_total"]) for seat in seated])
            not_best += best is not None and best != winners
        key = play_key(
            play["game_id"],
            play["played_on"],
            ((seat["player_id"], seat["score_total"]) for seat in seated),
        )
        if key is not None:
            alike[key] += 1

    owned = {game.uuid for game in export.games if game.owned}
    fits = Counter(
        "not owned"
        if play.game not in owned
        else "fits BowerShelf"
        if any(entry.player in people for entry in play.entries)
        else "neither person"
        for play in export.plays
    )

    live = "FROM plays WHERE deleted_at IS NULL"
    figures: list[tuple[str, object]] = [
        ("plays", len(plays)),
        ("first day", one(f"SELECT MIN(played_on) {live}")),
        ("last day", one(f"SELECT MAX(played_on) {live}")),
        ("games", one("SELECT COUNT(*) FROM games")),
        ("games with plays", one(f"SELECT COUNT(DISTINCT game_id) {live}")),
        ("players", one("SELECT COUNT(*) FROM players")),
        ("places", one("SELECT COUNT(*) FROM places")),
        ("plays with a BoardGameGeek id", one(f"SELECT COUNT(bgg_play_id) {live}")),
        ("plays with a sheet", one(f"SELECT COUNT(sheet_version_id) {live}")),
        (
            "games with a sheet",
            one(f"SELECT COUNT(DISTINCT game_id) {live} AND sheet_version_id IS NOT NULL"),
        ),
        ("sheets with values", with_values),
        ("sheets that add up", adds_up),
        ("scores written as sums", sums),
        ("scores ending in +", open_ended),
        ("plays where somebody has no score", no_score),
        ("plays without a winner", no_winner),
        ("of these co-operative", no_winner_coop),
        ("plays whose winner is not simply the best score", not_best),
        ("plays with teams", one(f"SELECT COUNT(*) {live} AND uses_teams = 1")),
        ("ignored plays", one(f"SELECT COUNT(*) {live} AND ignored = 1")),
        ("longest duration", one(f"SELECT MAX(duration_minutes) {live}")),
        *(
            (f"scoringSetting {setting}", number)
            for setting, number in connection.execute(
                f"SELECT scoring_setting, COUNT(*) {live} AND scoring_setting IS NOT NULL"
                " GROUP BY scoring_setting ORDER BY scoring_setting"
            ).fetchall()
        ),
        ("probable duplicates", sum(number * (number - 1) // 2 for number in alike.values())),
        ("fits BowerShelf", fits["fits BowerShelf"]),
        ("not owned", fits["not owned"]),
        ("neither person", fits["neither person"]),
    ]
    return [(label, str(value)) for label, value in figures]


# As the web app reads a colour: three or six hexadecimal digits, with or without ``#``.
_COLOUR = re.compile(r"#?(?:[0-9a-fA-F]{3}){1,2}")


def _shape(colour: str) -> str:
    """The form of a colour with nothing of its value: digits become 0 and letters a."""
    return "".join("0" if c.isdigit() else "a" if c.isalpha() else c for c in colour[:20])


def sheet_figures(connection: sqlite3.Connection) -> list[tuple[str, str]]:
    """What the score sheets hold, as counts and shapes only."""
    layouts = [
        json.loads(row[0]) for row in connection.execute("SELECT layout FROM sheet_versions")
    ]
    lines = [line for layout in layouts for part in layout["sections"] for line in part["rows"]]
    colours = [value for line in lines for value in (line["color"], line["text_color"]) if value]
    shapes = Counter(_shape(colour) for colour in colours)
    figures: list[tuple[str, object]] = [
        ("layouts", len(layouts)),
        ("lines", len(lines)),
        ("lines with a colour", sum(bool(line["color"]) for line in lines)),
        *((f"colour shape {shape}", number) for shape, number in sorted(shapes.items())),
        ("colours that cannot be read", sum(not _COLOUR.fullmatch(c.strip()) for c in colours)),
        (
            "layouts not scored by the best total",
            sum(layout["score_type"] != "bestTotalWins" for layout in layouts),
        ),
    ]
    return [(label, str(value)) for label, value in figures]
