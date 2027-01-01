import pytest

from tiebreaker.scores import is_blank, parse


@pytest.mark.parametrize("text", [None, "", "  "])
def test_blank_is_no_score_and_never_zero(text: str | None) -> None:
    score = parse(text)
    assert is_blank(text)
    assert (score.text, score.total, score.terms, score.open_ended) == (None, None, 0, False)


@pytest.mark.parametrize(
    ("text", "total", "terms", "open_ended"),
    [
        ("0", 0, 1, False),
        ("-18", -18, 1, False),
        ("23+24-8", 39, 3, False),
        ("7+7+5+6+", 25, 4, True),
        ("10+5", 15, 2, False),
        ("47.3", 47.3, 1, False),
        ("1.1+2.2", 3.3, 2, False),
        ("5+-3", 2, 2, False),
        ("5--3", 8, 2, False),
        (" 4 + 4 ", 8, 2, False),
        ("+5", 5, 1, False),
    ],
)
def test_sums(text: str, total: float, terms: int, open_ended: bool) -> None:
    score = parse(text)
    assert score.text == text
    assert score.total == total  # exactly: added as decimals
    assert (score.terms, score.open_ended) == (terms, open_ended)
    assert score.is_sum is (terms >= 2 or open_ended)


@pytest.mark.parametrize(
    "text",
    [
        "+",
        "5-",
        "1e5",
        "\u0663",
        "__import__('os')",
        "2*3",
        "5++3",
        "1 2",
        "1" * 10,
        "1.2345",
        "1+" * 250 + "1",
        "5\n",
    ],
)
def test_anything_else_is_kept_without_a_total(text: str) -> None:
    score = parse(text)
    assert (score.text, score.total, score.is_sum) == (text, None, False)


def test_the_longest_score_still_counts() -> None:
    assert parse("1+" * 249 + "10").total == 259
