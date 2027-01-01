"""The lists to choose from."""

from fastapi import FastAPI
from fastapi.testclient import TestClient

from tests import exports
from tests.conftest import Account
from tests.test_import_api import send


def test_counts_names_and_years(client: TestClient, app: FastAPI, account: Account) -> None:
    assert send(client, exports.everything()).status_code == 201
    body = client.get("/api/v1/records").json()
    plays = len(exports.everything()["plays"])
    games = {item["name"]: item for item in body["games"]}
    assert list(games) == sorted(games)
    assert sum(item["plays"] for item in games.values()) == plays
    assert games["Example Expansion"]["as_expansion"] == 1
    assert games["Example Expansion"]["plays"] == 0
    assert games["Example Expansion"]["last_played_on"] is None
    assert games["Example Game 2"]["highest_wins"] is False
    assert games["Example Game 1"]["version"] == 1
    players = {item["name"]: item for item in body["players"]}
    # Two nameless seats of one play are one play.
    assert players["Anonymous player"]["plays"] == 1
    assert players["Player One"]["plays"] == plays
    assert players["Player One"]["user_id"] is None
    assert [item["name"] for item in body["places"]] == ["Place One", "Place Two"]
    assert body["years"] == ["2020"]


def test_nothing_from_the_bin(client: TestClient, app: FastAPI, account: Account) -> None:
    assert send(client, exports.everything()).status_code == 201
    with app.state.database.write() as connection:
        connection.execute("UPDATE plays SET deleted_at = '2026-01-01T00:00:00Z'")
        connection.execute("UPDATE places SET deleted_at = '2026-01-01T00:00:00Z'")
    body = client.get("/api/v1/records").json()
    assert all(item["plays"] == 0 for kind in ("games", "players") for item in body[kind])
    assert all(item["as_expansion"] == 0 for item in body["games"])
    assert (body["places"], body["years"]) == ([], [])
