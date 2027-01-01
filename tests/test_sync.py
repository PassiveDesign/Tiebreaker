"""The feed returns every change exactly once across pages."""

import threading
from collections.abc import Callable
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from tests import exports
from tests.conftest import PASSPHRASE, Account, make_client
from tests.test_import_api import send
from tiebreaker.security.sessions import COOKIE

PAGE_SIZES = [1, 3, 7, 500]


def page(client: TestClient, since: str | None, limit: int) -> dict[str, Any]:
    params: dict[str, Any] = {"limit": limit}
    if since is not None:
        params["since"] = since
    response = client.get("/api/v1/sync", params=params)
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    assert len(body["changes"]) <= limit
    return body


def read_feed(
    client: TestClient,
    limit: int,
    between: Callable[[], None] = lambda: None,
    since: str | None = None,
) -> tuple[list[dict[str, Any]], str]:
    changes: list[dict[str, Any]] = []
    while True:
        body = page(client, since, limit)
        changes += body["changes"]
        since = body["next"]
        if not body["has_more"]:
            return changes, str(since)
        between()


def table(app: FastAPI) -> list[tuple[int, str]]:
    with app.state.database.read() as connection:
        return [
            (row["seq"], row["op"])
            for row in connection.execute("SELECT seq, op FROM changes ORDER BY seq")
        ]


def received(changes: list[dict[str, Any]]) -> list[tuple[int, str]]:
    return [(item["seq"], item["op"]) for item in changes]


class Activity:
    """Imports with approved changes, and new plays."""

    def __init__(self, client: TestClient) -> None:
        self.client = client
        self.number = 0

    def import_(self, data: exports.Json) -> None:
        text = exports.text_of(data)
        shown = self.client.post("/api/v1/imports/preview", json={"text": text}).json()
        changes = [{"kind": item["kind"], "uuid": item["uuid"]} for item in shown["changed"]]
        body = {"text": text, "digest": shown["digest"], "changes": changes}
        response = self.client.post("/api/v1/imports", json=body)
        assert response.status_code in (200, 201), response.text

    def step(self) -> None:
        self.number += 1
        plays = self.client.get("/api/v1/plays", params={"limit": 1}).json()["plays"]
        [play] = plays
        body = {
            "game_id": play["game_id"],
            "played_on": "2026-12-31",
            "players": [{"player_id": play["players"][0]["player_id"], "score_text": "4"}],
        }
        assert self.client.post("/api/v1/plays", json=body).status_code == 201


@pytest.fixture
def busy(client: TestClient, account: Account) -> Activity:
    client.post(
        "/api/v1/users",
        json={"username": "second", "display_name": "Second", "password": PASSPHRASE},
    )
    activity = Activity(client)
    assert send(client, exports.everything()).status_code == 201
    for _ in range(5):
        activity.step()
    activity.import_(exports.later())
    renamed = exports.later()
    renamed["games"][0]["name"] = "Example Game Renamed"
    activity.import_(renamed)
    return activity


def test_every_change_exactly_once(client: TestClient, app: FastAPI, busy: Activity) -> None:
    expected = table(app)
    for limit in PAGE_SIZES:
        changes, _ = read_feed(client, limit)
        assert received(changes) == expected, limit
        assert {item["type"] for item in changes} == {
            "user",
            "game",
            "player",
            "place",
            "sheet",
            "play",
            "duplicate",  # the five alike plays of one day
        }


@pytest.mark.parametrize("limit", PAGE_SIZES[:3])
def test_writes_between_pages(client: TestClient, app: FastAPI, busy: Activity, limit: int) -> None:
    remaining = [25]

    def write_more() -> None:
        # One write per page, and only so many, so that paging can catch up.
        if remaining[0]:
            remaining[0] -= 1
            busy.step()

    changes, _ = read_feed(client, limit, between=write_more)
    assert received(changes) == table(app)


def test_a_writer_running_during_paging(client: TestClient, app: FastAPI, busy: Activity) -> None:
    writer_client = make_client(app)
    writer_client.cookies = client.cookies
    writer = Activity(writer_client)
    failures: list[BaseException] = []

    def write() -> None:
        try:
            for _ in range(30):
                writer.step()
        except BaseException as error:
            failures.append(error)

    thread = threading.Thread(target=write)
    thread.start()
    changes, cursor = read_feed(client, 3)
    while thread.is_alive():
        more, cursor = read_feed(client, 3, since=cursor)
        changes += more
    thread.join()
    more, cursor = read_feed(client, 3, since=cursor)
    assert not failures
    assert received(changes + more) == table(app)


def test_replaying_the_feed_gives_the_live_records(
    client: TestClient, app: FastAPI, busy: Activity
) -> None:
    changes, _ = read_feed(client, 7)
    replayed: dict[str, dict[str, Any]] = {}
    for item in changes:
        replayed.setdefault(item["type"], {})[item["id"]] = item["data"]

    listed: dict[str, Any] = {}
    cursor = None
    while True:
        params: dict[str, Any] = {"limit": 200} | ({"before": cursor} if cursor else {})
        body = client.get("/api/v1/plays", params=params).json()
        listed |= {play["id"]: play for play in body["plays"]}
        cursor = body["next"]
        if cursor is None:
            break
    assert replayed["play"] == listed
    assert replayed["user"] == {item["id"]: item for item in client.get("/api/v1/users").json()}
    counts = client.get("/api/v1/overview").json()
    for kind, name in (("game", "games"), ("player", "players"), ("place", "places")):
        assert len(replayed[kind]) == counts[name]
    with app.state.database.read() as connection:
        for kind, name in (("game", "games"), ("player", "players"), ("place", "places")):
            for row in connection.execute(f"SELECT id, name, version FROM {name}"):  # noqa: S608
                record = replayed[kind][row["id"]]
                assert (record["name"], record["version"]) == (row["name"], row["version"])


def test_page_boundaries_and_an_empty_follow_up(client: TestClient, account: Account) -> None:
    for name in ("second", "third"):
        client.post(
            "/api/v1/users",
            json={"username": name, "display_name": name, "password": PASSPHRASE},
        )
    exact = page(client, "0", 3)
    assert (len(exact["changes"]), exact["has_more"]) == (3, False)
    short = page(client, None, 2)
    assert (len(short["changes"]), short["has_more"], short["remaining"]) == (2, True, 1)
    rest = page(client, short["next"], 1)
    assert (len(rest["changes"]), rest["has_more"]) == (1, False)
    empty = page(client, rest["next"], 200)
    assert empty == {"changes": [], "next": rest["next"], "has_more": False, "remaining": 0}


def test_refused_cursors(client: TestClient, account: Account) -> None:
    good = page(client, None, 200)["next"]
    feed_id, seq = good.split(":")
    for bad in ("", "1", "abc:1", f"{feed_id}:", f"{feed_id}:-1", f"{feed_id}:x"):
        response = client.get("/api/v1/sync", params={"since": bad})
        assert response.status_code == 422, bad
        assert response.json()["detail"]["code"] == "bad_cursor"
    for foreign in (f"{'0' * 32}:{seq}", f"{feed_id}:{int(seq) + 1}"):
        response = client.get("/api/v1/sync", params={"since": foreign})
        assert response.status_code == 410, foreign
        assert response.json()["detail"]["code"] == "resync_required"
    assert client.get("/api/v1/sync?limit=501").status_code == 422
    assert client.get("/api/v1/sync?limit=0").status_code == 422


def test_sign_in_is_required(client: TestClient) -> None:
    assert client.get("/api/v1/sync").status_code == 401


def test_no_secrets_in_the_feed(client: TestClient, busy: Activity) -> None:
    changes, _ = read_feed(client, 500)
    text = repr(changes)
    for secret in (
        "password",
        "token",
        "$argon2",
        PASSPHRASE,
        client.cookies[COOKIE],
        exports.EMAIL,
        "example_user",
    ):
        assert secret not in text
