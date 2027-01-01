"""Scores are text first: a sum is kept as written, beside its total."""

import re
from dataclasses import dataclass
from decimal import Decimal

MAX_LENGTH = 500

_NUMBER = r"[0-9]{1,9}(?:\.[0-9]{1,3})?"
# [sign] number { (+|-) [-] number } [+], with spaces allowed between the parts.
_SUM = re.compile(rf" *(?:[+-] *)?{_NUMBER}(?: *[+-] *(?:- *)?{_NUMBER})*(?: *\+)? *")
_PART = re.compile(rf"{_NUMBER}|[+-]")


@dataclass(frozen=True)
class Score:
    text: str | None
    total: float | None
    terms: int = 0
    open_ended: bool = False

    @property
    def is_sum(self) -> bool:
        return self.terms >= 2 or self.open_ended


def is_blank(text: str | None) -> bool:
    return text is None or not text.strip()


def parse(text: str | None) -> Score:
    """Read a score. Blank is no score, never 0. Text that is not a sum is kept without a total."""
    if text is None or is_blank(text):
        return Score(None, None)
    if len(text) > MAX_LENGTH or not _SUM.fullmatch(text):
        return Score(text, None)
    total = Decimal(0)
    sign = 1
    terms = 0
    waiting = False  # an operator with no number after it yet
    for part in _PART.findall(text):
        if part in "+-":
            # "5+-3": the signs multiply.
            if part == "-":
                sign = -sign
            waiting = True
        else:
            total += sign * Decimal(part)
            sign = 1
            terms += 1
            waiting = False
    # Only a plus can be left over: the pattern allows nothing else at the end.
    return Score(text, float(total), terms, waiting)
