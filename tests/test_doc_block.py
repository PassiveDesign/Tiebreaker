"""The restore check runs the documented commands themselves, so they must be there."""

import runpy
from pathlib import Path

import pytest

ROOT = Path(__file__).parents[1]
block = runpy.run_path(str(ROOT / "scripts" / "ci" / "doc_block.py"))["block"]

ONE = "<!-- check: list -->\n```sh\nls\n```\n"


def test_one_block() -> None:
    assert block(ONE, "list") == "ls\n"


@pytest.mark.parametrize("text", ["nothing", ONE + ONE], ids=["none", "two"])
def test_none_or_two_are_refused(text: str) -> None:
    with pytest.raises(ValueError, match="blocks are called list"):
        block(text, "list")


def test_the_backup_guide_has_every_command() -> None:
    text = (ROOT / "docs" / "BACKUP.md").read_text("utf-8")
    for name in ("copy-out", "copy-out-unraid", "list", "restore", "copy-back"):
        assert "tiebreaker" in block(text, name)
