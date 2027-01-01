"""A BG Stats score sheet: its layout, which can be used again, and the cells filled in."""

import hashlib
import json
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any

from tiebreaker import scores
from tiebreaker.bgstats.read import Entry
from tiebreaker.security.body import parse_text, usable

Raw = Mapping[str, Any]

LAYOUT_FORMAT = 1
_KINDS = (("groups", "group"), ("rounds", "round"))


class BadSheet(ValueError):
    """The text is not a score sheet that can be read."""


@dataclass(frozen=True)
class Cell:
    key: str  # whose it is, as the sheet names them
    address: str  # "<section>.<section repeat>.<row>.<row repeat>"
    score: scores.Score
    negative: bool  # the line counts against the total


@dataclass(frozen=True)
class Sheet:
    layout: dict[str, Any]
    cells: tuple[Cell, ...]
    # Copies above one: "<section>" of a section, "<section>.<section repeat>.<row>" of a line.
    # Not part of the layout, so its hash does not change.
    repeats: dict[str, int] = field(default_factory=dict)

    @property
    def layout_text(self) -> str:
        return json.dumps(self.layout, ensure_ascii=False, sort_keys=True, separators=(",", ":"))

    @property
    def layout_hash(self) -> str:
        return hashlib.sha256(self.layout_text.encode()).hexdigest()


def _dicts(value: object) -> list[Raw]:
    if value is None:
        return []
    if not isinstance(value, list) or not all(isinstance(item, dict) for item in value):
        raise BadSheet("not a list of objects")
    return value


def _text(value: object) -> str | None:
    if isinstance(value, bool) or not isinstance(value, str | int | float):
        return None
    return str(value)


def _number(value: object) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def _flag(value: object) -> bool:
    return value in (True, 1)


def _labels(raw: Raw, lang: str | None) -> tuple[str, dict[str, str]]:
    """The label in the sheet's own language, and every translation by language code."""
    labels = {
        name.removeprefix("label-"): value
        for name, value in raw.items()
        if name.startswith("label-") and isinstance(value, str)
    }
    return labels.get(lang or "") or _text(raw.get("label")) or "", labels


def _row(raw: Raw, lang: str | None) -> dict[str, Any]:
    label, labels = _labels(raw, lang)
    kind = raw.get("type")
    expansions = raw.get("showWithExpansions")
    return {
        "label": label,
        "labels": labels,
        "type": kind if kind in ("checkbox", "radio") else "number",
        "value": _text(raw.get("value")),
        "negative": _flag(raw.get("negative")),
        "repeatable": _flag(raw.get("repeatable")),
        "is_extra": _flag(raw.get("isExtra")),
        "color": _text(raw.get("color")),
        "text_color": _text(raw.get("textColor")),
        "show_with_expansions": [value for value in expansions if _number(value) is not None]
        if isinstance(expansions, list)
        else [],
        "min_players": _number(raw.get("minPlayerCount")),
        "max_players": _number(raw.get("maxPlayerCount")),
    }


class _Folded:
    """Lines or sections, where a copy with the same template is a repeat, not another one."""

    def __init__(self) -> None:
        self.items: list[dict[str, Any]] = []
        self._seen: dict[tuple[str, str], tuple[int, int]] = {}  # -> (index, copies so far)

    def add(self, template: object, item: dict[str, Any]) -> tuple[int, int]:
        """The index of this one and which repeat of it this is."""
        if template is not None:
            key = (json.dumps(template, sort_keys=True), json.dumps(item, sort_keys=True))
            if key in self._seen:
                index, copies = self._seen[key]
                self._seen[key] = (index, copies + 1)
                return index, copies
            self._seen[key] = (len(self.items), 1)
        self.items.append(item)
        return len(self.items) - 1, 0


def _cells_of(raw: Raw) -> dict[str, scores.Score]:
    filled = raw.get("scores")
    if filled is None:
        return {}
    if not isinstance(filled, dict):
        raise BadSheet("scores is not an object")
    cells: dict[str, scores.Score] = {}
    for key, value in filled.items():
        score = scores.parse(_text(value))
        if score.text is not None:
            cells.setdefault(key.lower(), score)
    return cells


def read_sheet(text: str | None) -> Sheet | None:
    """The sheet in a play's ``scoresheet``, ``None`` when there is none, or ``BadSheet``."""
    if text is None or text.strip() in ("", "null"):
        return None
    try:
        data = parse_text(text)
    except (ValueError, RecursionError):
        raise BadSheet("not JSON") from None
    if not isinstance(data, dict) or not usable(data):
        raise BadSheet("not an object")
    lang = _text(data.get("langCode"))
    sections = _Folded()
    cells: list[Cell] = []
    repeats: dict[str, int] = {}
    for name, kind in _KINDS:
        for raw in _dicts(data.get(name)):
            rows = _Folded()
            filled: list[tuple[int, int, dict[str, scores.Score], bool]] = []
            for raw_row in _dicts(raw.get("rows")):
                row = _row(raw_row, lang)
                index, repeat = rows.add(raw_row.get("templateId"), row)
                filled.append((index, repeat, _cells_of(raw_row), row["negative"]))
            section = {
                "kind": kind,
                "label": _labels(raw, lang)[0],
                "max_repeat": _number(raw.get("maxRepeat")),
                "has_subtotal": _flag(raw.get("hasSubTotal")),
                "hide_label": _flag(raw.get("hideSingleGroupLabel")),
                "is_extra": _flag(raw.get("isExtra")),
                "rows": rows.items,
            }
            at, again = sections.add(raw.get("templateId"), section)
            if again:
                repeats[str(at)] = max(repeats.get(str(at), 1), again + 1)
            for index, repeat, _, _ in filled:
                if repeat:
                    line = f"{at}.{again}.{index}"
                    repeats[line] = max(repeats.get(line, 1), repeat + 1)
            cells.extend(
                Cell(key, f"{at}.{again}.{index}.{repeat}", score, negative)
                for index, repeat, values, negative in filled
                for key, score in values.items()
            )
    layout = {
        "format": LAYOUT_FORMAT,
        "lang": lang,
        "score_type": _text(data.get("scoreType")),
        "sections": sections.items,
    }
    return Sheet(layout, tuple(cells), repeats)


def player_total(sheet: Sheet, key: str) -> float | None:
    """What the sheet adds up to for one key, or ``None`` when no cell of theirs has a number."""
    values = [
        -abs(Decimal(str(cell.score.total))) if cell.negative else Decimal(str(cell.score.total))
        for cell in sheet.cells
        if cell.key == key and cell.score.total is not None
    ]
    return float(sum(values, Decimal(0))) if values else None


def seat_keys(entries: Sequence[Entry]) -> list[str | None]:
    """What a sheet calls each seat."""
    return [entry.score_uuid or entry.player for entry in entries]


def owners(sheet: Sheet, entries: Sequence[Entry]) -> list[int | None]:
    """For each cell the position of its seat. ``None`` when no seat, or more than one, fits."""
    positions: dict[str, list[int]] = {}
    for position, key in enumerate(seat_keys(entries)):
        if key is not None:
            positions.setdefault(key, []).append(position)
    return [
        found[0] if len(found := positions.get(cell.key, [])) == 1 else None for cell in sheet.cells
    ]


def differs(sheet: Sheet, entries: Sequence[Entry]) -> bool:
    """Whether any seat's cells add up to something other than its recorded score."""
    mine = owners(sheet, entries)
    for position, key in enumerate(seat_keys(entries)):
        if key is None or position not in mine:
            continue
        total = player_total(sheet, key)
        recorded = entries[position].score.total
        if total is not None and recorded is not None and total != recorded:
            return True
    return False
