"""Who the scores say has won, for a new play. An imported winner is never worked out."""

from collections.abc import Sequence
from dataclasses import dataclass


@dataclass(frozen=True)
class GameRule:
    cooperative: bool = False
    highest_wins: bool = True
    no_points: bool = False


@dataclass(frozen=True)
class Seat:
    total: float | None
    team: str | None = None


def suggest_winners(game: GameRule, entries: Sequence[Seat]) -> list[int] | None:
    """The positions of the suggested winners, or ``None`` when the scores cannot tell.

    Every tie wins. With teams, everybody on a best scorer's team wins.
    """
    if game.cooperative or game.no_points:
        return None
    totals = [seat.total for seat in entries if seat.total is not None]
    if not totals:
        return None
    best = max(totals) if game.highest_wins else min(totals)
    teams = {seat.team for seat in entries if seat.total == best and seat.team}
    return [
        position
        for position, seat in enumerate(entries)
        if seat.total == best or (seat.team and seat.team in teams)
    ]
