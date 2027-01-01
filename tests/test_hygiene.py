import pytest

from scripts.hygiene import forbidden_path, scan_text

LONG = "abcdefgh" * 3


@pytest.mark.parametrize(
    "path",
    [".env", "sub/.env.local", "LOCAL-ENV.md", "plan-tb-1.md", "research/notes.md", "a/x.db-wal"],
)
def test_forbidden_paths(path: str) -> None:
    assert forbidden_path(path) is not None


@pytest.mark.parametrize("path", ["BGStatsExport.json", "a/BGStatsExport_2.json", "a/x.bgsplay"])
def test_export_files_are_forbidden(path: str) -> None:
    assert forbidden_path(path) == "export-file"


@pytest.mark.parametrize(
    "path", [".env.example", "README.md", "server/tiebreaker/db.py", "docs/planning.txt"]
)
def test_allowed_paths(path: str) -> None:
    assert forbidden_path(path) is None


POSITIVE = [
    ("private-address", "host " + "10." + "1.2.3."),
    ("private-address", "host " + "172." + "20.0.1"),
    ("private-address", "http://" + "192." + "168.1.5:8486"),
    ("home-path", "/ho" + "me/someone/file"),
    ("home-path", "/Us" + "ers/someone/file"),
    ("home-path", "C:\\Us" + "ers\\someone"),
    ("private-key", "-----BEG" + "IN OPENSSH PRIVATE KEY-----"),
    ("github-token", "gh" + "p_" + "a1" * 18),
    ("aws-key", "AK" + "IA" + "ABCDEFGH" * 2),
    ("assigned-secret", "API_TOK" + f'EN = "{LONG}"'),
    ("assigned-secret", '"pass' + f'word": "{LONG}"'),
    ("assigned-secret", "client_sec" + f"ret: str = '{LONG}'"),
]

NEGATIVE = [
    ("private-address", "host 192.0.2.1 and 198.51.100.7, version 2.10.1.2.3"),
    ("private-address", "host 172.32.0.1"),
    ("home-path", "GET /api/v1/users and the home page"),
    ("private-key", "-----BEGIN PUBLIC KEY-----"),
    ("github-token", "gh" + "p_short"),
    ("aws-key", "AKIA is a prefix"),
    ("assigned-secret", "pass" + 'word = "too-short"'),
    ("assigned-secret", "tok" + "en = secrets.token_urlsafe(32)"),
]


@pytest.mark.parametrize(("rule", "line"), POSITIVE)
def test_rule_finds(rule: str, line: str) -> None:
    findings = scan_text("sample.txt", "first\n" + line)
    assert [(f.line, f.rule) for f in findings] == [(2, rule)]


@pytest.mark.parametrize(("rule", "line"), NEGATIVE)
def test_rule_ignores(rule: str, line: str) -> None:
    assert rule not in [f.rule for f in scan_text("sample.txt", line)]
