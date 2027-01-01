"""An invented household, made and read through the API of a running container.

Used by restore_check.sh. Standard library only, so that it runs on the CI runner. The pass
phrase is in ``E2E_PHRASE``.

Usage: household.py <base address> <state file> <command> [words]
"""

import hashlib
import json
import os
import sys
import time
import urllib.error
import urllib.request
from http.cookiejar import LWPCookieJar
from pathlib import Path
from typing import Any


class Server:
    def __init__(self, base: str, state: str) -> None:
        self.base = base
        self.cookies = LWPCookieJar(state)
        if Path(state).exists():
            self.cookies.load(ignore_discard=True)
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.cookies))
        self.csrf = "1"

    def request(self, method: str, path: str, body: Any = None) -> tuple[int, bytes]:
        data = None if body is None else json.dumps(body).encode()
        headers = {"X-Tiebreaker-CSRF": self.csrf}
        if data is not None:
            headers["Content-Type"] = "application/json"
        asked = urllib.request.Request(  # noqa: S310 - the address of the container under test
            f"{self.base}/api/v1{path}", data=data, headers=headers, method=method
        )
        try:
            with self.opener.open(asked, timeout=60) as reply:
                return reply.status, reply.read()
        except urllib.error.HTTPError as error:
            return error.code, error.read()

    def call(self, method: str, path: str, body: Any = None) -> Any:
        status, data = self.request(method, path, body)
        if status >= 300:
            raise SystemExit(f"{method} {path} answered {status}: {data[:300]!r}")
        return json.loads(data) if data else None

    def keep(self, reply: dict[str, Any]) -> None:
        self.csrf = reply["csrf_token"]
        self.cookies.save(ignore_discard=True)

    def sign_in(self) -> None:
        body = {"username": "first", "password": os.environ["E2E_PHRASE"]}
        self.keep(self.call("POST", "/session", body))

    def resume(self) -> None:
        self.csrf = self.call("GET", "/session")["csrf_token"]

    def feed(self) -> tuple[list[dict[str, Any]], str]:
        changes: list[dict[str, Any]] = []
        since = ""
        while True:
            query = f"?limit=500&since={since}" if since else "?limit=500"
            page = self.call("GET", f"/sync{query}")
            changes += page["changes"]
            since = page["next"]
            if not page["has_more"]:
                return changes, since


def populate(server: Server) -> None:
    """Two people, three games, a guest, a place and five plays, one of them in the bin and one
    on a score sheet.
    """
    second = {
        "username": "second",
        "display_name": "Second",
        "password": os.environ["E2E_PHRASE"],
    }
    server.call("POST", "/users", second)
    games = [server.call("POST", "/games", {"name": f"Game {n}"})["id"] for n in (1, 2, 3)]
    people = [
        server.call("POST", "/players", {"name": name})["id"]
        for name in ("Player One", "Player Two", "A Guest")
    ]
    place = server.call("POST", "/places", {"name": "Place One"})["id"]
    plays = []
    for number, game in enumerate((games[0], games[1], games[2], games[0]), 1):
        body = {
            "game_id": game,
            "place_id": place,
            "played_on": f"2026-02-0{number}",
            "players": [
                {"player_id": player, "score_text": f"{number}+{seat}"}
                for seat, player in enumerate(people)
            ],
        }
        plays.append(server.call("POST", "/plays", body)["play"])
    server.call("DELETE", f"/plays/{plays[-1]['id']}?version={plays[-1]['version']}")
    sheet_play(server, games[1], people, place)


def sheet_play(server: Server, game: str, people: list[str], place: str) -> None:
    """So that a restore is held to sheet versions, cells and repeats too."""
    line: dict[str, Any] = {
        "label": "Line",
        "labels": {},
        "type": "number",
        "value": None,
        "negative": False,
        "repeatable": True,
        "is_extra": False,
        "color": None,
        "text_color": None,
        "show_with_expansions": [],
        "min_players": None,
        "max_players": None,
    }
    section = {
        "kind": "round",
        "label": "Round",
        "max_repeat": None,
        "has_subtotal": True,
        "hide_label": False,
        "is_extra": False,
        "rows": [line],
    }
    layout = {"format": 1, "lang": None, "score_type": "bestTotalWins", "sections": [section]}
    body = {"game_id": game, "name": "Sheet One", "layout": layout}
    sheet = server.call("POST", "/sheets", body)["sheet"]
    play = {
        "game_id": game,
        "place_id": place,
        "played_on": "2026-02-05",
        "sheet_version_id": sheet["versions"][0]["id"],
        "sheet_repeats": {"0": 2},
        "players": [
            {"player_id": player, "cells": {"0.0.0.0": "3+4", "0.1.0.0": str(seat)}}  # noqa: S104 - cell addresses
            for seat, player in enumerate(people)
        ],
    }
    server.call("POST", "/plays", play)


def summary(server: Server) -> dict[str, Any]:
    """How many of each live record there are, and a hash of every one."""
    changes, _ = server.feed()
    live: dict[tuple[str, str], Any] = {}
    for change in changes:
        key = (change["type"], change["id"])
        if change["op"] == "delete":
            live.pop(key, None)
        else:
            live[key] = change["data"]
    counts: dict[str, int] = {}
    hashes = {}
    for (kind, record_id), data in live.items():
        counts[kind] = counts.get(kind, 0) + 1
        text = json.dumps(data, sort_keys=True).encode()
        hashes[f"{kind}/{record_id}"] = hashlib.sha256(text).hexdigest()
    return {"counts": counts, "records": hashes}


def backup(server: Server) -> None:
    """ "Back up now", and wait for it."""
    server.call("POST", "/backups", {})
    for _ in range(600):
        if not server.call("GET", "/backups")["running"]:
            return
        time.sleep(0.5)
    raise SystemExit("the backup did not end")


def main() -> None:
    base, state, command, *words = sys.argv[1:]
    server = Server(base, state)
    if command == "setup":
        body = {
            "code": words[0],
            "username": "first",
            "display_name": "First",
            "password": os.environ["E2E_PHRASE"],
        }
        server.keep(server.call("POST", "/setup", body))
        return
    if command == "status-of":  # with the old cookie, as it is
        print(server.request(words[0], words[1])[0])
        return
    if command == "since":  # signed in afresh, with a cursor from before
        server.sign_in()
        print(server.request("GET", f"/sync?since={words[0]}")[0])
        return
    if command in ("summary", "cursor"):
        server.sign_in()
    else:
        server.resume()
    if command == "populate":
        populate(server)
    elif command == "add":
        server.call("POST", "/games", {"name": words[0]})
    elif command == "summary":
        print(json.dumps(summary(server), sort_keys=True))
    elif command == "cursor":
        print(server.feed()[1])
    elif command == "backup":
        backup(server)
    else:
        raise SystemExit(f"no command {command}")


if __name__ == "__main__":
    main()
