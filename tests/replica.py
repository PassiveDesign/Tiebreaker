"""One invented household and everything the server says about it.

``web/tests/cases/replica.json`` holds the result: the phone's copy is loaded from ``changes``
and must give each recorded reply itself. Make it again with:

    PYTHONPATH=server uv run --locked python -m tests.replica > web/tests/cases/replica.json

The ids are counted, the clock stands still unless it is moved, and the feed has a fixed id,
so a fresh run writes the same file. Records made without moving the clock are tied on
purpose, and so are names: the server breaks ties, and the phone must break them alike.
"""

# A cell's address, such as "0.0.0.0", is not an address of the network.
# ruff: noqa: S104

import contextlib
import json
import sys
from collections.abc import Iterator
from itertools import combinations, count
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any
from unittest.mock import patch
from urllib.parse import urlencode
from uuid import UUID

from fastapi import FastAPI
from fastapi.testclient import TestClient

from tests import exports
from tests.conftest import PASSPHRASE, FakeClock, cheap_hasher, claim, make_client
from tests.sheet_layouts import layout, line, part
from tests.test_import_api import send
from tiebreaker import __version__, ids, scores, store
from tiebreaker.app import create_app
from tiebreaker.config import Settings
from tiebreaker.recorder import record

FEED_ID = "0" * 32
STAMP = "2026-01-01T12:00:00Z"
CASES: dict[str, Any] = json.loads(
    (Path(__file__).parents[1] / "web" / "tests" / "cases" / "statistics.json").read_text("utf-8")
)
# Names that test the order: marks, letters that fold to two, and a character outside the
# basic plane beside one near its end.
NAMES = (
    "Émile",
    "emile",
    "Straße",
    "STRASSE",
    "Æble",
    "Οδος",
    "Twin",
    "Twin",
    "\U0001f600 Astral",
    "～ Wide",
)


@contextlib.contextmanager
def counted() -> Iterator[None]:
    """Every id the server makes is the next number."""
    numbers = count(1)

    def made() -> UUID:
        return UUID(int=next(numbers) | 0x4000_8000 << 64, version=4)

    with patch.object(ids, "uuid4", made):
        yield


def _ok(response: Any, status: int = 200) -> Any:
    assert response.status_code == status, response.text
    return response.json() if response.content else None


class _Home:
    def __init__(self, app: FastAPI, client: TestClient, clock: FakeClock, user_id: str) -> None:
        self.app = app
        self.client = client
        self.clock = clock
        self.user_id = user_id

    def add(self, kind: str, name: str, **more: Any) -> str:
        made = _ok(self.client.post(f"/api/v1/{kind}", json={"name": name} | more), 201)
        return str(made["id"])

    def play(self, body: dict[str, Any], client: TestClient | None = None) -> dict[str, Any]:
        made = _ok((client or self.client).post("/api/v1/plays", json=body), 201)
        play: dict[str, Any] = made["play"]
        return play

    def cases(self) -> None:
        """The history of ``cases/statistics.json``, with its ignored, binned and nameless."""
        named: dict[str, str] = {}
        for name, rules in CASES["games"].items():
            named[name] = self.add("games", name, **rules)
        for kind in ("players", "places"):
            for name in CASES[kind]:
                named[name] = self.add(kind, name)
        named["N"] = ids.canonical_id(None)
        made = []
        with self.app.state.database.write() as connection:
            nameless = store.add(
                connection,
                "player",
                named["N"],
                {"name": "Anonymous player", "is_anonymous": True},
                STAMP,
            )
            self._record(connection, "player", nameless)
            for play in CASES["plays"]:
                play_id = ids.canonical_id(None)
                values = {
                    "game_id": named[play["game"]],
                    "place_id": named.get(play["place"]),
                    "played_on": play["day"],
                    "ignored": play.get("ignored", False),
                }
                store.add_play(connection, play_id, values, STAMP)
                for position, (who, text, winner, *team) in enumerate(play["seats"]):
                    score = scores.parse(text)
                    seat = {
                        "position": position,
                        "player_id": named.get(who),
                        "score_text": score.text,
                        "score_total": score.total,
                        "winner": winner,
                        "team": team[0] if team else None,
                    }
                    store.add_seat(connection, ids.canonical_id(None), play_id, seat)
                for name in play.get("expansions", []):
                    store.add_expansion(connection, play_id, named[name], None)
                self._record(connection, "play", store.play(connection, play_id))
                made.append(play_id)
        for play_id, play in zip(made, CASES["plays"], strict=True):
            if "then" in play:
                _ok(self.client.delete(f"/api/v1/plays/{play_id}?version=1"), 204)
            if play.get("then") == "restore":
                _ok(self.client.post(f"/api/v1/bin/{play_id}/restore"))

    def _record(self, connection: Any, kind: Any, form: dict[str, Any]) -> None:
        record(
            connection,
            actor_id=self.user_id,
            at=self.clock.now(),
            entity_type=kind,
            entity_id=form["id"],
            version=form["version"],
            action="create",
            before=None,
            after=form,
        )

    def names(self) -> None:
        """One play for every pair of names that could be ordered two ways."""
        places = [self.add("places", name) for name in NAMES[:4]]
        people = [self.add("players", name) for name in NAMES]
        games = [self.add("games", name) for name in NAMES]
        for number, game_id in enumerate(games):
            self.play(
                {
                    "game_id": game_id,
                    "place_id": places[number % len(places)],
                    "played_on": "2023-06-01",
                    "players": [
                        {"player_id": people[number], "score_text": "5", "winner": True},
                        {"player_id": people[number - 1], "score_text": "5", "winner": True},
                    ],
                    "comments": "Ein Fußball-Abend" if number == 2 else None,
                    "winner_note": "ÆBLER" if number == 3 else None,
                }
            )

    def sheets(self) -> None:
        records = _ok(self.client.get("/api/v1/records"))
        found = {item["name"]: item["id"] for item in records["games"]}
        game_id = found["High"]
        people = [item["id"] for item in records["players"] if item["name"] in ("One", "Two")]
        built = _ok(
            self.client.post(
                "/api/v1/sheets",
                json={"game_id": game_id, "name": "Built", "layout": layout()},
            ),
            201,
        )["sheet"]
        self.play(
            {
                "game_id": game_id,
                "played_on": "2026-03-01",
                "sheet_version_id": built["versions"][0]["id"],
                "players": [
                    {"player_id": people[0], "cells": {"0.0.0.0": "10+2", "0.0.1.0": "3"}},
                    {"player_id": people[1], "cells": {"0.0.0.0": "7"}},
                ],
                "started_at": "2026-01-01T09:00:00Z",
                "entered_at": "2026-01-01T10:00:00Z",
            }
        )
        edited = layout(part([line("Line One", color="#123456")]))
        _ok(
            self.client.patch(
                f"/api/v1/sheets/{built['id']}", json={"version": 1, "layout": edited}
            )
        )
        _ok(
            self.client.post(
                "/api/v1/sheets",
                json={"game_id": game_id, "name": "Another", "layout": layout()},
            ),
            201,
        )

    def joined_and_binned(self) -> None:
        kept, gone = self.add("games", "Kept Game"), self.add("games", "Gone Game")
        person = self.add("players", "Lonely")
        for number, game_id in enumerate((kept, gone, gone)):
            play = self.play(
                {
                    "game_id": game_id,
                    "played_on": f"2022-01-0{number + 1}",
                    "players": [{"player_id": person, "score_text": str(number)}],
                }
            )
        _ok(self.client.delete(f"/api/v1/plays/{play['id']}?version=1"), 204)
        body = {"into": kept, "version": 1, "into_version": 1}
        _ok(self.client.post(f"/api/v1/games/{gone}/join", json=body))

    def pair(self, second: TestClient) -> None:
        """One game scored on two phones: the pair stays open."""
        records = _ok(self.client.get("/api/v1/records"))
        game_id = next(item["id"] for item in records["games"] if item["name"] == "Low")
        people = [item["id"] for item in records["players"] if item["name"] in ("One", "Two")]
        for number, client in enumerate((self.client, second)):
            self.play(
                {
                    "game_id": game_id,
                    "played_on": "2026-04-01",
                    "players": [
                        {"player_id": people[0], "score_text": str(number)},
                        {"player_id": people[1], "score_text": "9"},
                    ],
                },
                client,
            )


def _changes(client: TestClient) -> list[dict[str, Any]]:
    found: list[dict[str, Any]] = []
    since = "0"
    while True:
        page = _ok(client.get("/api/v1/sync", params={"since": since, "limit": 500}))
        found += page["changes"]
        since = page["next"]
        if not page["has_more"]:
            return found


def _paths(client: TestClient) -> Iterator[str]:
    records = _ok(client.get("/api/v1/records"))
    games = [item["id"] for item in records["games"]]
    people = [item["id"] for item in records["players"] if item["name"] != "Anonymous player"]
    by_name = {
        item["name"]: item["id"]
        for kind in ("games", "players", "places")
        for item in records[kind]
    }
    yield from ("/records", "/overview", "/users", "/duplicates")
    sheets = []
    for name in ("High", "Sheet Game", "Low"):
        yield f"/sheets?game_id={by_name[name]}"
        listed = _ok(client.get("/api/v1/sheets", params={"game_id": by_name[name]}))
        sheets += [item["id"] for item in listed["sheets"]]
    yield from (f"/sheets/{sheet_id}" for sheet_id in sheets)

    everything = _ok(client.get("/api/v1/history", params={"limit": 200}))
    with_sheet: list[str] = []
    without: list[str] = []
    for item in everything["items"]:
        play = _ok(client.get(f"/api/v1/plays/{item['id']}"))["play"]
        (with_sheet if play["sheet_version_id"] else without).append(item["id"])
    yield from (f"/plays/{play_id}" for play_id in [*with_sheet, *without[:8]])

    chosen: list[dict[str, str]] = [
        {"game_id": by_name["High"]},
        {"player_id": by_name["Two"]},
        {"place_id": by_name["Q1"]},
        {"year": "2025"},
        {"expansion_id": by_name["Extra"]},
        {"game_id": by_name["High"], "year": "2025"},
        {"player_id": by_name["One"], "place_id": by_name["Q2"]},
        *({"q": word} for word in ("high", "ÆBLE", "fussball", "emile", "strasse", "one q1")),
        *({"q": word} for word in ("extra", "οδοσ", "nothing at all")),
    ]
    yield "/history?limit=200"
    for filters in chosen:
        yield f"/history?{urlencode(filters | {'limit': 200})}"
    for offset in range(0, everything["total"] + 7, 7):
        yield f"/history?limit=7&offset={offset}"

    filtered: list[dict[str, str]] = [
        {},
        {"year": "2025"},
        {"place_id": by_name["Q1"]},
        {"year": "2025", "place_id": by_name["Q1"]},
    ]
    cases = [by_name[name] for name in CASES["players"]]
    for filters in filtered:
        query = f"?{urlencode(filters)}" if filters else ""
        yield f"/statistics{query}"
        yield from (f"/statistics/games/{game_id}{query}" for game_id in games)
        yield from (f"/statistics/people/{player_id}{query}" for player_id in people)
        for a, b in combinations(cases, 2):
            yield f"/statistics/head-to-head?{urlencode({'a': a, 'b': b} | filters)}"
    one_game = {"a": by_name["One"], "b": by_name["Two"], "game_id": by_name["High"]}
    yield f"/statistics/head-to-head?{urlencode(one_game)}"


def build(folder: Path) -> dict[str, Any]:
    with counted():
        clock = FakeClock()
        settings = Settings(config_dir=folder)
        app = create_app(settings, clock=clock, hasher=cheap_hasher(), background=False)
        with app.state.database.write() as connection:
            connection.execute("UPDATE meta SET value = ? WHERE key = 'feed_id'", (FEED_ID,))
        with make_client(app) as client:
            first = claim(client, app)
            _ok(
                client.post(
                    "/api/v1/users",
                    json={"username": "second", "display_name": "Second", "password": PASSPHRASE},
                ),
                201,
            )
            second = make_client(app)
            signed = second.post(
                "/api/v1/session", json={"username": "second", "password": PASSPHRASE}
            )
            other = _ok(signed)["user"]["id"]
            home = _Home(app, client, clock, first.user_id)
            home.cases()
            assert send(client, exports.everything()).status_code == 201
            assert send(client, exports.full_sheet()).status_code == 201
            home.names()
            home.sheets()
            home.joined_and_binned()
            clock.advance(seconds=10)
            home.pair(second)
            replies = [
                {"path": path, "reply": _ok(client.get(f"/api/v1{path}"))}
                for path in _paths(client)
            ]
            return {
                "people": [first.user_id, other],
                "version": __version__,
                "changes": _changes(client),
                "replies": replies,
            }


def text() -> str:
    with TemporaryDirectory() as folder:
        made = build(Path(folder))
    lines = [
        f' "{name}": [\n'
        + ",\n".join(f"  {json.dumps(item, ensure_ascii=False)}" for item in made[name])
        + "\n ]"
        for name in ("changes", "replies")
    ]
    head = f' "people": {json.dumps(made["people"])},\n "version": "{made["version"]}",\n'
    return "{\n" + head + ",\n".join(lines) + "\n}\n"


if __name__ == "__main__":
    sys.stdout.write(text())
