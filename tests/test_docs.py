"""Every shell block works when pasted on its own, and every link leads somewhere."""

import re
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).parents[1]
DOCUMENTS = [ROOT / "README.md", *sorted((ROOT / "docs").glob("*.md"))]
_BLOCK = re.compile(r"^```(?:sh|bash)\n(.*?)^```$", re.MULTILINE | re.DOTALL)
_LINK = re.compile(r"\]\((?!https?:|mailto:|#)([^)#]+)(?:#[^)]*)?\)")
_PLACEHOLDER = re.compile(r"<[A-Za-z][A-Za-z0-9 _-]*>|\.\.\.|…")


@pytest.mark.parametrize("document", DOCUMENTS, ids=lambda path: path.name)
def test_shell_blocks_can_be_pasted(document: Path) -> None:
    for block in _BLOCK.findall(document.read_text("utf-8")):
        checked = subprocess.run(  # noqa: S603 - reads the block, runs nothing
            ["/bin/sh", "-n"], input=block, capture_output=True, text=True, timeout=10
        )
        assert checked.returncode == 0, f"{block}\n{checked.stderr}"
        assert not _PLACEHOLDER.search(block), block


@pytest.mark.parametrize("document", DOCUMENTS, ids=lambda path: path.name)
def test_relative_links_exist(document: Path) -> None:
    for target in _LINK.findall(document.read_text("utf-8")):
        assert (document.parent / target).exists(), target
