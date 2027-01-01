"""The cases the server and the web app share for what a sheet adds up to."""

import json
from pathlib import Path
from typing import Any

import pytest

from tiebreaker.layout import Layout, has_cell, seat_total
from tiebreaker.recording import filled

CASES: list[dict[str, Any]] = json.loads(
    (Path(__file__).parents[1] / "web" / "tests" / "cases" / "sheets.json").read_text("utf-8")
)


@pytest.mark.parametrize("case", CASES, ids=[case["name"] for case in CASES])
def test_shared_cases(case: dict[str, Any]) -> None:
    layout = Layout.model_validate(case["layout"]).model_dump()
    assert all(has_cell(layout, address) for address in case["visible"])
    cells = [filled(seat) for seat in case["cells"]]
    assert [seat_total(layout, mine) for mine in cells] == case["totals"]
    for section, expected in case.get("subtotals", {}).items():
        within = [
            {a: text for a, text in mine.items() if a.split(".")[0] == section} for mine in cells
        ]
        assert [seat_total(layout, mine) for mine in within] == expected
