"""Import an export into a database that is thrown away, and print counts only.

Run from the repository root: ``python scripts/check_export.py <file>``. Nothing it prints holds
a name, a uuid, a comment or a path; a failure names only the kind of error and the step.
"""

import argparse
import json
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))

from tiebreaker.bgstats.counts import count, household, sheet_figures  # noqa: E402
from tiebreaker.bgstats.plan import plan  # noqa: E402
from tiebreaker.bgstats.read import read  # noqa: E402
from tiebreaker.bgstats.write import write  # noqa: E402
from tiebreaker.clock import SystemClock, format_time  # noqa: E402
from tiebreaker.db import Database  # noqa: E402
from tiebreaker.migrate import migrate  # noqa: E402

_USER = "check"


def _chosen(text: str, references: str) -> set[str]:
    """The uuids of the players with these numbers in the file."""
    wanted = {int(part) for part in references.split(",")}
    found = {
        player["id"]: str(player["uuid"]).strip().lower()
        for player in json.loads(text)["players"]
        if player.get("id") in wanted
    }
    if set(found) != wanted:
        raise ValueError("no such player")
    return set(found.values())


def _report(text: str, references: str | None, folder: Path, sheets: bool) -> list[tuple[str, str]]:
    step = "read"
    try:
        export = read(text)
        people = household(export) if references is None else _chosen(text, references)
        step = "database"
        migrate(folder / "check.db")
        database = Database(folder / "check.db")
        clock = SystemClock()
        with database.write() as connection:
            stamp = format_time(clock.now())
            connection.execute(
                "INSERT INTO users"
                " (id, username, display_name, password_hash, created_at, updated_at)"
                " VALUES (?, ?, ?, 'none', ?, ?)",
                (_USER, _USER, _USER, stamp, stamp),
            )

        def bring_in() -> int:
            with database.write() as connection:
                result = write(
                    connection,
                    export,
                    plan(connection, export),
                    actor_id=_USER,
                    now=clock.now(),
                    logins={},
                    changes=(),
                )
            return sum(result.added.values())

        step = "import"
        bring_in()
        step = "second import"
        again = bring_in()
        step = "count"
        with database.read() as connection:
            figures = count(connection, export, people)
            more = sheet_figures(connection) if sheets else []
    except Exception as error:
        # Never the message or a traceback: either could hold something from the file.
        raise SystemExit(f"failed: {type(error).__name__} in {step}") from None
    return [*figures, ("added the second time", str(again)), *more]


def main() -> int:
    parser = argparse.ArgumentParser(description="Counts of a BG Stats export, and nothing else.")
    parser.add_argument("file", type=Path)
    parser.add_argument("--people", help="the two of the household, as numbers of that file")
    parser.add_argument("--sheets", action="store_true", help="also count what the sheets hold")
    args = parser.parse_args()
    try:
        text = args.file.read_text("utf-8-sig")
        read(text)
    except Exception as error:
        print(f"failed: {type(error).__name__} in read", file=sys.stderr)
        return 2
    with tempfile.TemporaryDirectory() as folder:
        for label, value in _report(text, args.people, Path(folder), args.sheets):
            print(f"{label}: {value}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
