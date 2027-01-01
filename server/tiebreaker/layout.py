"""A score sheet's layout: what may be stored, its canonical text and what its cells add up to.

The form is the importer's own (``bgstats/sheets.py``), with one optional key more,
``show_with_games``, because a game made here has no BoardGameGeek id.
"""

import hashlib
import json
from collections.abc import Mapping
from decimal import Decimal
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from tiebreaker import scores
from tiebreaker.errors import api_error

MAX_SECTIONS = 100
MAX_ROWS = 300
MAX_TEXT = 200_000
MAX_REPEATS = 200

_Label = Annotated[str, StringConstraints(max_length=500)]
_Colour = Annotated[str, StringConstraints(max_length=50)]
_Code = Annotated[str, StringConstraints(max_length=50)]


class _Part(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Row(_Part):
    label: _Label
    labels: dict[_Code, _Label]
    type: Literal["number", "checkbox", "radio"]
    value: _Code | None
    negative: bool
    repeatable: bool
    is_extra: bool
    color: _Colour | None
    text_color: _Colour | None
    show_with_expansions: list[int] = Field(max_length=100)
    min_players: int | None
    max_players: int | None
    show_with_games: list[_Code] = Field(default_factory=list, max_length=100)


class Section(_Part):
    kind: Literal["group", "round"]
    label: _Label
    max_repeat: int | None
    has_subtotal: bool
    hide_label: bool
    is_extra: bool
    rows: list[Row] = Field(max_length=MAX_ROWS)


class Layout(_Part):
    format: Literal[1]
    lang: _Code | None
    score_type: _Code | None
    sections: list[Section] = Field(max_length=MAX_SECTIONS)


def text_of(layout: Mapping[str, Any]) -> tuple[str, str]:
    """The text and its SHA-256, written as the importer writes a layout."""
    text = json.dumps(layout, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return text, hashlib.sha256(text.encode()).hexdigest()


def canonical(layout: Layout) -> tuple[str, str]:
    """As ``text_of``. An empty ``show_with_games`` is left out, so that an imported layout
    saved unchanged has its old hash.
    """
    found = layout.model_dump()
    for section in found["sections"]:
        for row in section["rows"]:
            if not row["show_with_games"]:
                del row["show_with_games"]
    return text_of(found)


def checked(layout: Layout) -> tuple[str, str]:
    """The canonical form of a layout somebody built, or why it cannot be stored."""
    rows = sum(len(section.rows) for section in layout.sections)
    if not rows:
        raise api_error(422, "empty_sheet", "A sheet needs at least one line")
    text, digest = canonical(layout)
    if rows > MAX_ROWS or len(text) > MAX_TEXT:
        raise api_error(422, "too_large_sheet", "That sheet is too large")
    return text, digest


def _parts(address: str) -> tuple[int, int, int, int]:
    section, again, row, repeat = (int(part) for part in address.split("."))
    return section, again, row, repeat


def has_cell(layout: Mapping[str, Any], address: str) -> bool:
    """Whether the section and the line exist. The repeat numbers are only kept small."""
    section, again, row, repeat = _parts(address)
    sections = layout["sections"]
    return (
        section < len(sections)
        and row < len(sections[section]["rows"])
        and again < MAX_REPEATS
        and repeat < MAX_REPEATS
    )


def seat_total(layout: Mapping[str, Any], cells: Mapping[str, str]) -> float | None:
    """What one seat's cells add up to, or ``None`` when none of them has a number."""
    values: list[Decimal] = []
    for address, text in cells.items():
        total = scores.parse(text).total
        if total is None:
            continue
        section, _, row, _ = _parts(address)
        value = Decimal(str(total))
        negative = layout["sections"][section]["rows"][row]["negative"]
        values.append(-abs(value) if negative else value)
    return float(sum(values, Decimal(0))) if values else None
