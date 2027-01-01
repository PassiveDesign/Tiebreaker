"""New plays, their winners, and the order of the history."""

# A cell's address, such as "0.0.0.0", is not an address of the network.
# ruff: noqa: S104

from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests import exports
from tests.conftest import Account, FakeClock
from tests.exports import uid
from tests.sheet_plays import Table, cells_of, scores_of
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


@pytest.fixture
def table(client: TestClient, account: Account) -> Table:
    return Table(client)


def test_a_play_on_a_sheet_is_scored_by_its_cells(table: Table) -> None:
    body = table.body(
        {"0.0.0.0": "20+5", "0.0.1.0": "3", "0.0.2.1": "5", "1.2.0.0": " "},
        {"0.0.0.0": "lots"},
        sheet_repeats={"0.0.2": 2, "1": 3, "0.0.0": 1},
    )
    body["players"][0]["score_text"] = "999"
    body["players"][1]["score_text"] = "999"
    response = table.client.post(PLAYS, json=body)
    assert response.status_code == 201, response.text
    play = response.json()["play"]
    assert scores_of(play) == [("27", 27), (None, None)]
    assert cells_of(play, 0) == {"0.0.0.0": "20+5", "0.0.1.0": "3", "0.0.2.1": "5"}
    assert cells_of(play, 1) == {"0.0.0.0": "lots"}
    assert play["sheet_repeats"] == {"0.0.2": 2, "1": 3}
    assert play["sheet_version_id"] == table.version
    assert [seat["winner"] for seat in play["players"]] == [True, False]
    shown = table.client.get(f"{PLAYS}/{play['id']}").json()["sheet"]
    assert shown == {
        "sheet_id": table.sheet["id"],
        "name": "Sheet",
        "version_id": table.version,
        "number": 1,
        "is_latest": True,
        "layout": table.sheet["versions"][0]["layout"],
        "expansion_bgg_ids": [],
    }


def test_a_seat_without_cells_keeps_the_score_sent(table: Table) -> None:
    body = table.body({"0.0.0.0": "1.5"}, None)
    body["players"][1]["score_text"] = "4+1"
    play = table.client.post(PLAYS, json=body).json()["play"]
    assert scores_of(play) == [("1.5", 1.5), ("4+1", 5)]


@pytest.mark.parametrize(
    "over,cells,code",
    [
        ({}, {"0.0.3.0": "1"}, "bad_cell"),
        ({}, {"2.0.0.0": "1"}, "bad_cell"),
        ({}, {"0.200.0.0": "1"}, "bad_cell"),
        ({"sheet_version_id": None}, {"0.0.0.0": "1"}, "bad_cell"),
        ({"sheet_version_id": None, "sheet_repeats": {"0": 2}}, {}, "bad_cell"),
        ({"sheet_version_id": "nothing"}, {}, "unknown_id"),
        ({}, {"0.0.0": "1"}, None),
        ({"sheet_repeats": {"0": 201}}, {}, None),
        ({}, {"0.0.0.0": "1" * 501}, None),
        ({"started_at": "2026-01-01T10:00:00"}, {}, None),
    ],
)
def test_what_a_sheet_refuses(
    table: Table, over: dict[str, Any], cells: dict[str, str], code: str | None
) -> None:
    response = table.client.post(PLAYS, json=table.body(cells, None, **over))
    assert response.status_code == 422, response.text
    if code:
        assert response.json()["detail"]["code"] == code


def test_a_superseded_version_is_fine_and_another_games_is_not(table: Table) -> None:
    changed = table.sheet["versions"][0]["layout"]
    changed["sections"][0]["rows"][0]["label"] = "Renamed"
    path = f"/api/v1/sheets/{table.sheet['id']}"
    assert table.client.patch(path, json={"version": 1, "layout": changed}).status_code == 200
    play = table.record({"0.0.0.0": "1"}, None)
    shown = table.client.get(f"{PLAYS}/{play['id']}").json()["sheet"]
    assert (shown["number"], shown["is_latest"]) == (1, False)
    other = table.client.post("/api/v1/games", json={"name": "Other"}).json()["id"]
    response = table.client.post(PLAYS, json=table.body({}, None, game_id=other))
    assert response.json()["detail"]["code"] == "other_game"


def test_when_scoring_began_and_finished(table: Table) -> None:
    times = {"started_at": "2026-01-01T20:00:00+11:00", "entered_at": "2026-01-01T21:00:00+11:00"}
    live = table.record(None, None, **times)
    assert (live["started_at"], live["finished_at"]) == (
        "2026-01-01T09:00:00Z",
        "2026-01-01T10:00:00Z",
    )
    assert live["entered_at"] == "2026-01-01 10:00:00"
    past = table.record(None, None, entered_at="2026-01-01T10:00:00Z")
    assert (past["started_at"], past["finished_at"]) == (None, None)
    wrong = table.record(
        None, None, started_at="2026-01-01T11:00:00Z", entered_at="2026-01-01T10:00:00Z"
    )
    assert (wrong["started_at"], wrong["finished_at"]) == (None, None)
    nothing = table.record(None, None)
    assert (nothing["started_at"], nothing["finished_at"]) == (None, None)
    assert nothing["entered_at"] == "2026-01-01 12:00:00"


def test_a_time_in_the_future_is_now_and_a_silly_one_is_none(table: Table) -> None:
    later = table.record(None, None, entered_at="2026-06-01T00:00:00Z")
    assert later["entered_at"] == "2026-01-01 12:00:00"
    silly = table.record(None, None, entered_at="0001-01-01T00:00:00+14:00")
    assert silly["entered_at"] == "2026-01-01 12:00:00"


def test_order_within_a_day_is_by_when_it_was_scored(table: Table) -> None:
    later = table.record(None, None, entered_at="2026-01-01T11:00:00Z")
    earlier = table.record(None, None, entered_at="2026-01-01T09:00:00Z")
    listed = table.client.get("/api/v1/history").json()["items"]
    assert [item["id"] for item in listed] == [later["id"], earlier["id"]]
