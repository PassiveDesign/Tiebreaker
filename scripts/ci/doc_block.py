"""Print the shell block that follows ``<!-- check: NAME -->``, so that CI runs what is documented.

Usage: doc_block.py <file.md> <name>
"""

import re
import sys
from pathlib import Path


def block(text: str, name: str) -> str:
    """The one block with this name. Raises ``ValueError`` when there is none, or two."""
    found = re.findall(
        rf"^<!-- check: {re.escape(name)} -->\n+```sh\n(.*?)^```$", text, re.MULTILINE | re.DOTALL
    )
    if len(found) != 1:
        raise ValueError(f"{len(found)} blocks are called {name}")
    return str(found[0])


def main() -> None:
    print(block(Path(sys.argv[1]).read_text("utf-8"), sys.argv[2]), end="")


if __name__ == "__main__":
    main()
