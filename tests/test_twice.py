"""The same game scored twice (hard problem 8)."""

from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from tests.conftest import Account
from tests.two_phones import add, second_login


class House:
    def __init__(self, app: FastAPI, client: TestClient) -> None:
        self.first = client
        self.second = second_login(app, client)
        self.game = add(client, "games", "Example Game")
        self.one = add(client, "players", "Player One")
        self.two = add(client, "players", "Player Two")
        self.guest = add(client, "players", "Guest")

    def record(
        self,
        scores: list[tuple[str, str | None]],
        client: TestClient | None = None,
        game: str | None = None,
        day: str = "2026-01-01",
        times: tuple[str, str] | None = None,
        **over: Any,
    ) -> dict[str, Any]:
        body = {
            "game_id": game or self.game,
            "played_on": day,
            "players": [{"player_id": who, "score_text": text} for who, text in scores],
        } | over
        if times:
            body["started_at"] = f"2026-01-01T{times[0]}:00Z"
            body["entered_at"] = f"2026-01-01T{times[1]}:00Z"
        response = (client or self.first).post("/api/v1/plays", json=body)
        assert response.status_code in (200, 201), response.text
        play: dict[str, Any] = response.json()["play"]
        return play

    def pairs(self) -> list[dict[str, Any]]:
        found: list[dict[str, Any]] = self.first.get("/api/v1/duplicates").json()["pairs"]
        return found

    def choose(self, pair: dict[str, Any], **sent: Any) -> Any:
        body = {"version": pair["version"]} | sent
        return self.first.post(f"/api/v1/duplicates/{pair['id']}", json=body)


@pytest.fixture
def house(app: FastAPI, client: TestClient, account: Account) -> House:
    return House(app, client)


def ids(pair: dict[str, Any]) -> set[str]:
    return {item["play"]["id"] for item in pair["plays"]}


@pytest.mark.parametrize("second_first", [False, True])
def test_two_phones_each_with_its_own_guest(house: House, second_first: bool) -> None:
    mine = add(house.first, "players", "Visitor")
    theirs = add(house.second, "players", "Visitor")
    sent = [
        lambda: house.record([(house.one, "10"), (mine, "8")]),
        lambda: house.record([(house.one, "11"), (theirs, "7")], house.second),
    ]
    made = [send() for send in (reversed(sent) if second_first else sent)]
    [pair] = house.pairs()
    assert ids(pair) == {play["id"] for play in made}
    assert len({item["recorded_by"] for item in pair["plays"]}) == 2
    for play in made:
        assert house.first.get(f"/api/v1/plays/{play['id']}").json()["play"] == play


def test_a_game_added_on_both_phones_and_a_forgotten_guest(house: House) -> None:
    game = add(house.second, "games", "example game")
    house.record([(house.one, "1"), (house.two, "2"), (house.guest, "3")])
    house.record([(house.one, "4"), (house.two, "5")], house.second, game=game)
    assert len(house.pairs()) == 1


@pytest.mark.parametrize("other", ["day", "game", "people"])
def test_what_differs_is_not_flagged(house: House, other: str) -> None:
    house.record([(house.one, "1"), (house.two, "2")])
    if other == "day":
        house.record([(house.one, "1"), (house.two, "2")], house.second, day="2026-01-02")
    elif other == "game":
        game = add(house.first, "games", "Another")
        house.record([(house.one, "1"), (house.two, "2")], house.second, game=game)
    else:
        house.record([(house.one, "1"), (house.guest, "2")], house.second)
    assert house.pairs() == []


def test_sent_twice_is_one_flag(house: House) -> None:
    house.record([(house.one, "1"), (house.two, "2")])
    for _ in range(2):
        house.record(
            [(house.one, "3"), (house.two, "4")],
            house.second,
            id="11111111-1111-4111-8111-111111111111",
        )
    assert len(house.pairs()) == 1


def test_only_the_times_say_so(house: House) -> None:
    house.record([(house.one, "1"), (house.two, "2")], times=("09:00", "10:00"))
    house.record([(house.one, "3"), (house.two, "4")], times=("10:00", "11:00"))
    house.record([(house.one, "5"), (house.two, "6")], entered_at="2026-01-01T09:30:00Z")
    assert house.pairs() == []
    house.record([(house.one, "7"), (house.two, "8")], times=("09:30", "09:45"))
    assert len(house.pairs()) == 1


def test_over_midnight(house: House) -> None:
    house.record([(house.one, "1"), (house.two, "2")], times=("09:00", "10:00"))
    later: list[tuple[str, str | None]] = [(house.one, "3"), (house.two, "4")]
    house.record(later, house.second, day="2026-01-02", times=("10:00", "11:00"))
    assert house.pairs() == []
    house.record(later, house.second, day="2026-01-02", times=("09:30", "10:00"))
    assert len(house.pairs()) == 1


_THREE: list[tuple[str, list[tuple[str | None, str | None]], dict[str, bool]]] = [
    ("different", [("1", "2"), ("3", "4"), ("5", "6")], {}),
    ("equal", [("1", "2"), ("1", "2"), ("1", "2")], {}),
    ("co-operative", [(None, None)] * 3, {"cooperative": True}),
    ("no-points", [(None, None)] * 3, {"no_points": True}),
    ("empty", [(None, None)] * 3, {}),
]


# Two past plays with equal totals are flagged (test_equal_totals), so "equal" is live only.
@pytest.mark.parametrize(
    "scores,rule,live",
    [
        pytest.param(scores, rule, live, id=f"{name}-{'live' if live else 'past'}")
        for name, scores, rule in _THREE
        for live in (True, False)
        if live or name != "equal"
    ],
)
def test_three_in_a_row_on_one_login(
    house: House,
    scores: list[tuple[str | None, str | None]],
    rule: dict[str, bool],
    live: bool,
) -> None:
    game = add(house.first, "games", "Rules", **rule)
    for number, (first, second) in enumerate(scores):
        times = (f"0{number + 1}:00", f"0{number + 2}:00") if live else None
        house.record([(house.one, first), (house.two, second)], game=game, times=times)
    assert house.pairs() == []


@pytest.mark.parametrize(
    "first,second,pairs",
    [
        ([("one", "1"), ("two", "2")], [("one", "1"), ("two", "2")], 1),
        ([("one", "1"), ("two", "2")], [("one", "1"), ("two", "3")], 0),
        ([("one", None), ("two", "2")], [("one", ""), ("two", "2")], 1),
        ([("one", "1"), ("two", "2"), ("guest", "3")], [("one", "1"), ("two", "2")], 1),
        ([("one", "1"), ("two", "2"), ("guest", "3")], [("one", "1"), ("two", "4")], 0),
    ],
    ids=["equal", "one-different", "one-empty", "guest-missing", "guest-missing-different"],
)
def test_equal_totals(
    house: House,
    first: list[tuple[str, str | None]],
    second: list[tuple[str, str | None]],
    pairs: int,
) -> None:
    for seats in (first, second):
        house.record([(getattr(house, who), text) for who, text in seats])
    assert len(house.pairs()) == pairs


def two(house: House) -> dict[str, Any]:
    house.record([(house.one, "1"), (house.two, "2")])
    house.record([(house.one, "3"), (house.two, "4")], house.second)
    [pair] = house.pairs()
    return pair


def test_keep_both_for_good(house: House) -> None:
    pair = two(house)
    assert house.choose(pair, keep="both").json()["pair"]["state"] == "both"
    assert house.pairs() == []
    house.record([(house.one, "3"), (house.two, "4")])
    assert all(ids(found) != ids(pair) for found in house.pairs())


def test_keep_one_and_bring_the_other_back(house: House) -> None:
    pair = two(house)
    stays, goes = (item["play"] for item in pair["plays"])
    response = house.choose(pair, keep=stays["id"], other_version=goes["version"])
    assert response.status_code == 200, response.text
    assert house.pairs() == []
    [binned] = house.first.get("/api/v1/bin").json()["items"]
    assert binned["id"] == goes["id"]
    back = house.first.post(f"/api/v1/bin/{goes['id']}/restore")
    assert back.status_code == 200, back.text
    after = house.first.get(f"/api/v1/plays/{goes['id']}").json()["play"]
    assert after | {"version": 1, "updated_at": goes["updated_at"]} == goes
    assert house.pairs() == []


def test_stale_choices(house: House) -> None:
    pair = two(house)
    stays, goes = (item["play"] for item in pair["plays"])
    moved = house.choose(pair, keep=stays["id"], other_version=goes["version"] + 1)
    assert (moved.status_code, moved.json()["detail"]["code"]) == (409, "stale_version")
    old = house.first.post(f"/api/v1/duplicates/{pair['id']}", json={"version": 7, "keep": "both"})
    assert old.status_code == 409
    assert house.choose(pair, keep="neither").status_code == 422
    assert len(house.pairs()) == 1


def test_a_binned_play_hides_its_open_pair_until_it_returns(house: House) -> None:
    pair = two(house)
    play = pair["plays"][0]["play"]
    assert house.first.delete(f"/api/v1/plays/{play['id']}?version=1").status_code == 204
    assert house.pairs() == []
    assert house.first.post(f"/api/v1/bin/{play['id']}/restore").status_code == 200
    assert [found["id"] for found in house.pairs()] == [pair["id"]]
