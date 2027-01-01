"""The history as a list: order, filters, search, pages and what it costs."""

from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from tests import exports
from tests.conftest import Account
from tests.exports import score
from tests.test_import_api import send
from tiebreaker import listing

HISTORY = "/api/v1/history"


def data() -> exports.Json:
    def play(number: int, game: int, day: str, players: list[exports.Json], **over: Any) -> Any:
        return exports.play(number, game, day, players, **{"locationRefId": 0} | over)

    return exports.export(
        games=[
            exports.game(1, "Æble Gård"),
            exports.game(2, "Ticket 50% Off"),
            exports.game(3, "Extra Box", isExpansion=1, isBaseGame=0),
        ],
        players=[
            exports.player(1, "Zoë"),
            exports.player(2, "Under_score"),
            exports.player(4, "Anonymous player", isAnonymous=True),
        ],
        places=[exports.place(1, "Kitchen Table")],
        plays=[
            play(1, 1, "2024-05-01", [score(1, "5", True), score(2, "3")], locationRefId=1),
            play(
                2,
                2,
                "2025-06-01",
                [score(1, "1"), score(4, "2", anonymousName="Visitor"), score(4, "3")],
                comments="Rainy evening",
            ),
            play(
                3,
                1,
                "2025-07-01",
                [score(2, "9", True)],
                expansionPlays=[{"gameRefId": 3, "bggId": 0}],
            ),
            play(4, 2, "2025-07-01", [score(1, "4", True)], entryDate="2025-07-01 23:00:00"),
        ],
    )


@pytest.fixture
def ids(client: TestClient, account: Account) -> dict[str, str]:
    assert send(client, data()).status_code == 201
    records = client.get("/api/v1/records").json()
    return {
        item["name"]: item["id"]
        for kind in ("games", "players", "places")
        for item in records[kind]
    }


def listed(client: TestClient, **params: Any) -> dict[str, Any]:
    response = client.get(HISTORY, params=params)
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


def days(client: TestClient, **params: Any) -> list[tuple[str, str]]:
    return [(item["played_on"], item["game"]) for item in listed(client, **params)["items"]]


FIRST = ("2024-05-01", "Æble Gård")
SECOND = ("2025-06-01", "Ticket 50% Off")
THIRD = ("2025-07-01", "Æble Gård")
FOURTH = ("2025-07-01", "Ticket 50% Off")


def test_order_total_and_an_item(client: TestClient, ids: dict[str, str]) -> None:
    assert days(client) == [FOURTH, THIRD, SECOND, FIRST]  # by entry within the day
    body = listed(client, limit=1, offset=2)
    assert body["total"] == 4
    [item] = body["items"]
    assert item["player_count"] == 3
    assert [seat["name"] for seat in item["players"]] == ["Zoë", "Visitor", "Someone"]
    assert item["has_notes"] and item["place"] is None and not item["cooperative"]
    assert listed(client)["items"][1]["expansions"] == ["Extra Box"]
    assert listed(client)["items"][3]["place"] == "Kitchen Table"


def test_each_filter_alone_and_two_together(client: TestClient, ids: dict[str, str]) -> None:
    assert days(client, game_id=ids["Æble Gård"]) == [THIRD, FIRST]
    assert days(client, player_id=ids["Under_score"]) == [THIRD, FIRST]
    assert days(client, place_id=ids["Kitchen Table"]) == [FIRST]
    assert days(client, year="2025") == [FOURTH, THIRD, SECOND]
    assert days(client, expansion_id=ids["Extra Box"]) == [THIRD]
    assert days(client, year="2025", game_id=ids["Æble Gård"]) == [THIRD]
    assert days(client, game_id="") == [FOURTH, THIRD, SECOND, FIRST]


def test_search(client: TestClient, ids: dict[str, str]) -> None:
    assert days(client, q="ÆBLE gard") == [THIRD, FIRST]
    assert days(client, q="aeble") == [THIRD, FIRST]
    assert days(client, q="zoe rainy") == [SECOND]  # two words in different fields
    assert days(client, q="kitchen") == [FIRST]
    assert days(client, q="visitor") == [SECOND]
    assert days(client, q="extra") == [THIRD]
    assert days(client, q="50%") == [FOURTH, SECOND]
    assert days(client, q="_") == [THIRD, FIRST]
    assert days(client, q="%") == [FOURTH, SECOND]
    assert days(client, q="nothing like it") == []


def test_what_is_refused(client: TestClient, account: Account) -> None:
    for params in ({"limit": 201}, {"limit": 0}, {"year": "25"}, {"q": "a" * 101}, {"offset": -1}):
        assert client.get(HISTORY, params=params).status_code == 422
    assert listed(client) == {"items": [], "total": 0}


def test_pages_equal_the_whole(client: TestClient, account: Account) -> None:
    assert send(client, exports.everything()).status_code == 201
    whole = listed(client, limit=200)["items"]
    for size in (1, 7):
        pages = [listed(client, limit=size, offset=at) for at in range(0, len(whole), size)]
        assert [item for page in pages for item in page["items"]] == whole


def test_a_page_takes_few_statements_and_no_sort(
    client: TestClient, app: FastAPI, account: Account
) -> None:
    assert send(client, exports.large()).status_code == 201
    statements: list[str] = []
    with app.state.database.read() as connection:
        connection.set_trace_callback(statements.append)
        page = listing.history(connection, listing.Filters(), 0, 200)
        connection.set_trace_callback(None)
        plan = " ".join(
            row["detail"]
            for row in connection.execute(
                "EXPLAIN QUERY PLAN " + listing._page_query("p.deleted_at IS NULL"), (200, 0)
            )
        )
    assert len(page["items"]) == 200
    assert len(statements) <= 5, statements
    assert "plays_history" in plan
    assert "USE TEMP B-TREE FOR ORDER BY" not in plan


def test_one_play_with_its_names(client: TestClient, ids: dict[str, str]) -> None:
    play_id = listed(client)["items"][1]["id"]
    body = client.get(f"/api/v1/plays/{play_id}").json()
    assert body["play"]["id"] == play_id
    assert body["names"]["games"] == {
        ids["Æble Gård"]: "Æble Gård",
        ids["Extra Box"]: "Extra Box",
    }
    assert body["names"]["players"] == {ids["Under_score"]: "Under_score"}
    assert body["names"]["places"] == {}
    missing = client.get("/api/v1/plays/nothing")
    assert (missing.status_code, missing.json()["detail"]["code"]) == (404, "not_found")


@pytest.mark.parametrize("path", [HISTORY, "/api/v1/records", "/api/v1/plays/x"])
def test_a_session_is_needed(client: TestClient, path: str) -> None:
    assert client.get(path).status_code == 401
