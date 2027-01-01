import pytest

from tiebreaker.rules import GameRule, Seat, suggest_winners


def seats(*totals: float | None) -> list[Seat]:
    return [Seat(total) for total in totals]


@pytest.mark.parametrize(
    ("rule", "entries", "expected"),
    [
        (GameRule(), seats(10, 30, 20), [1]),
        (GameRule(highest_wins=False), seats(10, 30, 20), [0]),
        (GameRule(), seats(30, 20, 30), [0, 2]),
        (GameRule(), seats(None, 5), [1]),
        (GameRule(highest_wins=False), seats(0, None), [0]),
        (GameRule(), seats(None, None), None),
        (GameRule(), [], None),
        (GameRule(cooperative=True), seats(10, 30), None),
        (GameRule(no_points=True), seats(10, 30), None),
    ],
)
def test_suggestion(rule: GameRule, entries: list[Seat], expected: list[int] | None) -> None:
    assert suggest_winners(rule, entries) == expected


def test_the_whole_team_of_the_best_scorer_wins() -> None:
    entries = [Seat(3, "a"), Seat(9, "b"), Seat(None, "b"), Seat(4, "a")]
    assert suggest_winners(GameRule(), entries) == [1, 2]
