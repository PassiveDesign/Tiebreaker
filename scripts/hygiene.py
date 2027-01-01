"""Refuse local files, private details and secrets in tracked files.

The patterns are assembled from fragments so this file does not match itself.
Findings never include the matched text.
"""

import fnmatch
import re
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path, PurePosixPath


@dataclass(frozen=True)
class Finding:
    path: str
    line: int
    rule: str


_OCTET = r"\.[0-9]{1,3}"
_PRIVATE_ADDRESS = (
    r"(?<![0-9.])(?:"
    + "1"
    + "0"
    + _OCTET * 3
    + "|"
    + "17"
    + "2"
    + r"\.(?:1[6-9]|2[0-9]|3[01])"
    + _OCTET * 2
    + "|"
    + "19"
    + "2"
    + r"\."
    + "168"
    + _OCTET * 2
    + r")(?!\.?[0-9])"
)
_USER = r"[A-Za-z0-9_][A-Za-z0-9_.-]*"
_HOME_PATH = (
    "(?:/" + "home" + "/|/" + "Users" + "/|" + r"[A-Za-z]:\\{1,2}" + "Users" + r"\\{1,2})" + _USER
)
_PRIVATE_KEY = "-----" + "BEGIN " + r"[A-Z0-9 ]*" + "PRIVATE " + "KEY"
_GITHUB_TOKEN = "(?:gh" + r"[pousr]_[A-Za-z0-9]{36,}|github" + r"_pat_[A-Za-z0-9_]{22,})"
_AWS_KEY = "(?:AK" + "IA|AS" + r"IA)[0-9A-Z]{16}(?![0-9A-Z])"
_ASSIGNED = (
    r"(?i:token|secret|password)[A-Za-z0-9_]*"
    r"""["']?\s*(?::\s*[A-Za-z_]+\s*)?[:=]\s*(?:"[^"]{16,}"|'[^']{16,}')"""
)

RULES: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("private-address", re.compile(_PRIVATE_ADDRESS)),
    ("home-path", re.compile(_HOME_PATH)),
    ("private-key", re.compile(_PRIVATE_KEY)),
    ("github-token", re.compile(_GITHUB_TOKEN)),
    ("aws-key", re.compile(_AWS_KEY)),
    ("assigned-secret", re.compile(_ASSIGNED)),
)


def forbidden_path(path: str) -> str | None:
    """Return the rule a tracked path breaks, or ``None``."""
    parts = PurePosixPath(path).parts
    name = parts[-1]
    if name == ".env" or (name.startswith(".env.") and name != ".env.example"):
        return "env-file"
    if name == "LOCAL-ENV.md":
        return "local-env"
    if fnmatch.fnmatchcase(name, "plan*.md"):
        return "plan-file"
    if "research" in parts[:-1]:
        return "research-file"
    if fnmatch.fnmatchcase(name, "*.db*"):
        return "database-file"
    if fnmatch.fnmatchcase(name, "BGStatsExport*.json") or name.endswith(".bgsplay"):
        return "export-file"
    return None


def scan_text(path: str, text: str) -> list[Finding]:
    return [
        Finding(path, number, rule)
        for number, line in enumerate(text.splitlines(), start=1)
        for rule, pattern in RULES
        if pattern.search(line)
    ]


def main() -> int:
    listed = subprocess.run(  # noqa: S603
        ["git", "ls-files", "-z"],  # noqa: S607
        check=True,
        capture_output=True,
    ).stdout.decode("utf-8")
    findings: list[Finding] = []
    for path in filter(None, listed.split("\0")):
        rule = forbidden_path(path)
        if rule:
            findings.append(Finding(path, 0, rule))
        file = Path(path)
        if not file.is_file():
            continue
        try:
            text = file.read_text("utf-8")
        except UnicodeDecodeError:
            continue
        findings.extend(scan_text(path, text))
    for finding in findings:
        print(f"{finding.path}:{finding.line}: {finding.rule}")
    return 1 if findings else 0


if __name__ == "__main__":
    sys.exit(main())
