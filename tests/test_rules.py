import json
from pathlib import Path
from typing import Any

import pytest

from tiebreaker.rules import GameRule, Seat, suggest_winners

# The web app suggests winners too, and both are held to these.
CASES: list[Any] = json.loads(
    (Path(__file__).parents[1] / "web" / "tests" / "cases" / "winners.json").read_text("utf-8")
)


@pytest.mark.parametrize(("rule", "entries", "expected"), CASES)
def test_suggestion(
    rule: dict[str, bool], entries: list[list[Any]], expected: list[int] | None
) -> None:
    seats = [Seat(total, team) for total, team in entries]
    assert suggest_winners(GameRule(**rule), seats) == expected
