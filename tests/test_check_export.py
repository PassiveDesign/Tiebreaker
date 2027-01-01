"""The check script, run as a program: counts only, and nothing left behind."""

import os
import subprocess
import sys
from pathlib import Path

import pytest

from tests import exports

ROOT = Path(__file__).parents[1]
SCRIPT = ROOT / "scripts" / "check_export.py"
PRIVATE = ("Player", "Example", "Place", "Visitor", exports.EMAIL, "aaaaaaaa", "dddddddd")


def data() -> exports.Json:
    """``everything()``, with one game owned, one owned only before, and one more play, of
    neither of the household.
    """
    found = exports.everything()
    found["games"][0]["copies"] = [{"statusOwned": True}]
    found["games"][1]["copies"] = [{"statusOwned": False, "statusPrevOwned": True}]
    found["plays"].append(
        exports.play(30, 1, "2020-01-30", [exports.score(3, "5", True)], comments="Player Three")
    )
    return found


# Worked out by hand from tests/exports.py.
EXPECTED = """\
plays: 25
first day: 2020-01-01
last day: 2020-01-30
games: 6
games with plays: 5
players: 5
places: 2
plays with a BoardGameGeek id: 24
plays with a sheet: 2
games with a sheet: 1
sheets with values: 2
sheets that add up: 2
scores written as sums: 2
scores ending in +: 1
plays where somebody has no score: 3
plays without a winner: 1
of these co-operative: 1
plays whose winner is not simply the best score: 2
plays with teams: 1
ignored plays: 1
longest duration: 18000
scoringSetting 0: 23
scoringSetting 1: 1
scoringSetting 6: 1
probable duplicates: 1
fits BowerShelf: 20
not owned: 4
neither person: 1
added the second time: 0
"""


def run(tmp_path: Path, content: str | None, *more: str, code: str = "") -> tuple[int, str, str]:
    """Run the script on a file of this content, with a temporary folder to look into."""
    file = tmp_path / "export.json"
    if content is not None:
        file.write_text(content, "utf-8")
    temporary = tmp_path / "tmp"
    temporary.mkdir(exist_ok=True)
    start = [sys.executable, str(SCRIPT)] if not code else [sys.executable, "-c", code]
    done = subprocess.run(  # noqa: S603
        [*start, str(file), *more],
        env=os.environ | {"TMPDIR": str(temporary)},
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )
    assert list(temporary.iterdir()) == []
    for private in (*PRIVATE, str(tmp_path)):
        assert private not in done.stdout + done.stderr
    return done.returncode, done.stdout, done.stderr


def test_the_counts(tmp_path: Path) -> None:
    assert run(tmp_path, exports.text_of(data())) == (0, EXPECTED, "")


def test_the_household_can_be_named(tmp_path: Path) -> None:
    status, out, _ = run(tmp_path, exports.text_of(data()), "--people", "1,3")
    assert status == 0
    assert "fits BowerShelf: 21\n" in out and "neither person: 0\n" in out
    status, out, err = run(tmp_path, exports.text_of(data()), "--people", "1,77")
    assert (status, out, err) == (1, "", "failed: ValueError in read\n")


@pytest.mark.parametrize(
    "content",
    [None, "Player One", '{"games": [], "plays": "Example Game"}'],
    ids=["no-file", "not-json", "not-an-export"],
)
def test_a_file_that_cannot_be_read(tmp_path: Path, content: str | None) -> None:
    status, out, err = run(tmp_path, content)
    assert (status, out) == (2, "")
    assert err.startswith("failed: ") and err.endswith(" in read\n")


def test_a_failing_importer_says_the_kind_and_the_step_only(tmp_path: Path) -> None:
    broken = f"""
import runpy, sys
sys.path.insert(0, {str(ROOT / "server")!r})
from tiebreaker import store

def add_play(*args):
    raise RuntimeError("Player One {exports.EMAIL}")

store.add_play = add_play
sys.argv = [{str(SCRIPT)!r}, *sys.argv[1:]]
runpy.run_path({str(SCRIPT)!r}, run_name="__main__")
"""
    status, out, err = run(tmp_path, exports.text_of(data()), code=broken)
    assert (status, out, err) == (1, "", "failed: RuntimeError in import\n")


SHEETS = """\
layouts: 1
lines: 10
lines with a colour: 3
colour shape #00000: 1
colour shape #0a0a0a: 1
colour shape #aaaaaa: 1
colour shape aa0000: 1
colours that cannot be read: 1
layouts not scored by the best total: 0
"""


def test_what_the_sheets_hold(tmp_path: Path) -> None:
    status, out, err = run(tmp_path, exports.text_of(exports.full_sheet()), "--sheets")
    assert (status, err) == (0, "")
    assert out.endswith("added the second time: 0\n" + SHEETS)
    for private in ("Line", "Group", "Sheet Game", "1b7f4d", "ffffff", "aa3311", "12345"):
        assert private not in out
