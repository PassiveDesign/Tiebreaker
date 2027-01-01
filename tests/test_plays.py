"""New plays, their winners, and the order of the history."""

from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests import exports
from tests.conftest import Account, FakeClock
from tests.exports import uid
from tests.test_import_api import send

PLAYS = "/api/v1/plays"


class Ids:
    def __init__(self, client: TestClient) -> None:
        """The ids here of the imported games, players and places, by their number."""
        self.found: dict[tuple[str, int], str] = {}
        changes = client.get("/api/v1/sync", params={"limit": 500}).json()["changes"]
        records = {(item["type"], item["id"]): item["data"] for item in changes}
        for (kind, entity_id), data in records.items():
            for data_set, name in (
                ("game", "games"),
                ("player", "players"),
                ("place", "locations"),
            ):
                if kind == data_set:
                    for item in exports.everything()[name]:
                        if item["name"] == data["name"]:
                            self.found[(kind, item["id"])] = entity_id

    def game(self, number: int) -> str:
        return self.found[("game", number)]

    def player(self, number: int) -> str:
        return self.found[("player", number)]


@pytest.fixture
def ids(client: TestClient, account: Account) -> Ids:
    assert send(client, exports.everything()).status_code == 201
    return Ids(client)


def everything_listed(client: TestClient, limit: int) -> Iterator[dict[str, Any]]:
    cursor = None
    while True:
        params: dict[str, Any] = {"limit": limit} | ({"before": cursor} if cursor else {})
        body = client.get(PLAYS, params=params).json()
        assert len(body["plays"]) <= limit
        yield from body["plays"]
        cursor = body["next"]
        if cursor is None:
            return


def test_case_17_days_first_then_the_time_of_entry(client: TestClient, ids: Ids) -> None:
    listed = list(everything_listed(client, 200))
    days = [play["played_on"] for play in listed]
    assert days == sorted(days, reverse=True)
    one_day = [play for play in listed if play["played_on"] == "2020-01-17"]
    # The file holds the later entry first; both say 10:00.
    assert [play["entered_at"][-8:] for play in one_day] == ["22:00:00", "21:00:00"]
    assert [play["players"][0]["score_text"] for play in one_day] == ["41", "51"]


@pytest.mark.parametrize("limit", [1, 7])
def test_paging_skips_and_repeats_nothing(client: TestClient, ids: Ids, limit: int) -> None:
    whole = [play["id"] for play in everything_listed(client, 200)]
    assert len(whole) == len(set(whole)) == len(exports.everything()["plays"])
    assert [play["id"] for play in everything_listed(client, limit)] == whole


def test_a_bad_cursor_and_limit(client: TestClient, account: Account) -> None:
    for cursor in ("x", "eyJ9", "WzEsMiwzXQ=="):
        response = client.get(PLAYS, params={"before": cursor})
        assert response.status_code == 422
        assert response.json()["detail"]["code"] == "bad_cursor"
    assert client.get(PLAYS, params={"limit": 0}).status_code == 422
    assert client.get(PLAYS, params={"limit": 201}).status_code == 422
    assert client.get(PLAYS).json() == {"plays": [], "next": None}


def new_play(ids: Ids, game: int = 1, *texts: str | None, **more: Any) -> dict[str, Any]:
    return {
        "game_id": ids.game(game),
        "played_on": "2026-12-31",
        "players": [
            {"player_id": ids.player(number), "score_text": text}
            for number, text in enumerate(texts or ("10", "20"), start=1)
        ],
        **more,
    }


def post(client: TestClient, body: dict[str, Any], status: int = 201) -> dict[str, Any]:
    response = client.post(PLAYS, json=body)
    assert response.status_code == status, response.text
    reply: dict[str, Any] = response.json()
    return reply


def winners(reply: dict[str, Any]) -> list[bool]:
    return [seat["winner"] for seat in reply["play"]["players"]]


@pytest.mark.parametrize(("game", "expected"), [(1, [False, True]), (2, [True, False])])
def test_the_winner_is_suggested(
    client: TestClient, ids: Ids, game: int, expected: list[bool]
) -> None:
    reply = post(client, new_play(ids, game))
    assert winners(reply) == expected
    assert reply["suggested"] == [expected.index(True)]
    assert reply["play"]["manual_winner"] is False


def test_the_suggestion_can_be_overruled_with_a_note(client: TestClient, ids: Ids) -> None:
    body = new_play(ids, winner_note="more coins")
    body["players"][0]["winner"] = True
    reply = post(client, body)
    assert winners(reply) == [True, False]
    assert (reply["suggested"], reply["play"]["manual_winner"]) == ([1], True)
    assert reply["play"]["winner_note"] == "more coins"


def test_several_winners_and_nobody(client: TestClient, ids: Ids) -> None:
    both = new_play(ids)
    for seat in both["players"]:
        seat["winner"] = True
    assert winners(post(client, both)) == [True, True]
    nobody = new_play(ids)
    for seat in nobody["players"]:
        seat["winner"] = False
    reply = post(client, nobody)
    assert winners(reply) == [False, False]
    assert reply["play"]["manual_winner"] is True


def test_a_co_operative_play(client: TestClient, ids: Ids) -> None:
    reply = post(client, new_play(ids, 3, None, None))
    assert (reply["suggested"], winners(reply)) == (None, [False, False])
    body = new_play(ids, 3, None, None)
    for seat in body["players"]:
        seat["winner"] = True
    reply = post(client, body)
    assert winners(reply) == [True, True] and reply["play"]["manual_winner"] is True


def test_scores_are_text_first(client: TestClient, ids: Ids) -> None:
    reply = post(client, new_play(ids, 1, "23+24-8", "", "lots"))
    assert [(seat["score_text"], seat["score_total"]) for seat in reply["play"]["players"]] == [
        ("23+24-8", 39),
        (None, None),
        ("lots", None),
    ]


def test_teams_and_the_rest_of_a_play(client: TestClient, ids: Ids, clock: FakeClock) -> None:
    body = new_play(ids, 4, "9", "3", "", duration_minutes=30, comments="Close")
    body["players"][0]["team"] = body["players"][2]["team"] = "Red"
    body["players"][1] |= {"team": "Blue", "role": "Scout", "start_player": True}
    body["expansions"] = [ids.game(5)]
    reply = post(client, body)
    assert winners(reply) == [True, False, True]
    play = reply["play"]
    assert (play["uses_teams"], play["duration_minutes"], play["comments"]) == (True, 30, "Close")
    assert play["expansions"] == [{"game_id": ids.game(5), "bgg_play_id": None}]
    assert play["entered_at"] == clock.now().strftime("%Y-%m-%d %H:%M:%S")
    assert (play["played_at"], play["bgg_play_id"], play["version"]) == (None, None, 1)


def test_the_same_id_twice_adds_once(client: TestClient, ids: Ids) -> None:
    body = new_play(ids, id="00000000-0000-4000-8000-000000000001")
    first = post(client, body)
    before = client.get("/api/v1/overview").json()["plays"]
    again = post(client, body | {"comments": "Different"}, status=200)
    assert again == first
    assert client.get("/api/v1/overview").json()["plays"] == before


@pytest.mark.parametrize(
    "change",
    [
        {"game_id": uid("game", 99)},
        {"place_id": "nowhere"},
        {"players": [{"player_id": "nobody"}]},
        {"expansions": ["nothing"]},
        {"players": []},
        {"played_on": "yesterday"},
    ],
)
def test_a_play_that_cannot_be_recorded(
    client: TestClient, ids: Ids, change: dict[str, Any]
) -> None:
    before = client.get("/api/v1/overview").json()
    post(client, new_play(ids) | change, status=422)
    assert client.get("/api/v1/overview").json() == before


def test_an_expansion_cannot_be_the_game_or_listed_twice(client: TestClient, ids: Ids) -> None:
    for expansions in ([ids.game(1)], [ids.game(5), ids.game(5)]):
        reply = post(client, new_play(ids, expansions=expansions), status=422)
        assert reply["detail"]["code"] == "bad_expansion"
