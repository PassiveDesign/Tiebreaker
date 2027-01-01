"""The file the web app is held to is what the server says today."""

import json
from pathlib import Path
from typing import Any

from tests import replica
from tiebreaker.text import fold

FILE = Path(__file__).parents[1] / "web" / "tests" / "cases" / "replica.json"


def test_the_file_is_current() -> None:
    assert replica.text() == FILE.read_text("utf-8")


def test_the_orders_hold_ties() -> None:
    made: dict[str, Any] = json.loads(FILE.read_text("utf-8"))
    replies = {item["path"]: item["reply"] for item in made["replies"]}
    players = replies["/records"]["players"]
    names = [item["name"] for item in players]
    folded = [fold(name) for name in names]
    assert folded == sorted(folded)
    # Equal once folded, so only the id decides.
    for first, second in (("Émile", "emile"), ("Straße", "STRASSE"), ("Twin", "Twin")):
        ties = [item["id"] for item in players if fold(item["name"]) == fold(first)]
        assert len(ties) == 2 and ties == sorted(ties), (first, second)
    # By code points the emoji is last; by UTF-16 units it would not be.
    assert names.index("～ Wide") < names.index("\U0001f600 Astral")
    assert replies["/duplicates"]["pairs"]
    assert {change["type"] for change in made["changes"]} == {
        "user",
        "game",
        "player",
        "place",
        "sheet",
        "play",
        "duplicate",
    }
    assert any(change["op"] == "delete" for change in made["changes"])
