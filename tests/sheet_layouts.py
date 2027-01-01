"""Invented layouts for the tests of sheets."""

from typing import Any

Json = dict[str, Any]


def line(label: str, **over: Any) -> Json:
    return {
        "label": label,
        "labels": {},
        "type": "number",
        "value": None,
        "negative": False,
        "repeatable": False,
        "is_extra": False,
        "color": None,
        "text_color": None,
        "show_with_expansions": [],
        "min_players": None,
        "max_players": None,
    } | over


def part(rows: list[Json], kind: str = "group", **over: Any) -> Json:
    return {
        "kind": kind,
        "label": "",
        "max_repeat": None,
        "has_subtotal": False,
        "hide_label": False,
        "is_extra": False,
        "rows": rows,
    } | over


def layout(*parts: Json, **over: Any) -> Json:
    return {
        "format": 1,
        "lang": "en",
        "score_type": "bestTotalWins",
        "sections": list(parts) or [part([line("Line One"), line("Line Two", negative=True)])],
    } | over
