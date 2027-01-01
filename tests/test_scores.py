import json
from pathlib import Path
from typing import Any

import pytest

from tiebreaker.scores import is_blank, parse

# The web app has its own parser, and both are held to these.
CASES: dict[str, Any] = json.loads(
    (Path(__file__).parents[1] / "web" / "tests" / "cases" / "scores.json").read_text("utf-8")
)


@pytest.mark.parametrize("text", CASES["blank"])
def test_blank_is_no_score_and_never_zero(text: str | None) -> None:
    score = parse(text)
    assert is_blank(text)
    assert (score.text, score.total, score.terms, score.open_ended) == (None, None, 0, False)


@pytest.mark.parametrize(("text", "total", "terms", "open_ended"), CASES["sums"])
def test_sums(text: str, total: float, terms: int, open_ended: bool) -> None:
    score = parse(text)
    assert score.text == text
    assert score.total == total  # exactly: added as decimals
    assert (score.terms, score.open_ended) == (terms, open_ended)
    assert score.is_sum is (terms >= 2 or open_ended)


@pytest.mark.parametrize("text", CASES["no_total"])
def test_anything_else_is_kept_without_a_total(text: str) -> None:
    score = parse(text)
    assert (score.text, score.total, score.is_sum) == (text, None, False)


def test_the_longest_score_still_counts() -> None:
    text, total = CASES["longest"]
    assert parse(text).total == total
