"""Every statistic against results worked out by hand.

The history and the results are typed in ``web/tests/cases/statistics.json``. If a figure
differs, the program is wrong until the arithmetic there is shown to be.
"""

import json
from pathlib import Path
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from tests.conftest import Account
from tiebreaker import scores, store
from tiebreaker.ids import canonical_id

CASES: dict[str, Any] = json.loads(
    (Path(__file__).parents[1] / "web" / "tests" / "cases" / "statistics.json").read_text("utf-8")
)
STAMP = "2026-01-01T00:00:00Z"


class History:
    def __init__(self, client: TestClient, app: FastAPI) -> None:
        self.client = client
        self.ids: dict[str, str] = {}
        for name, rules in CASES["games"].items():
            self._add("games", name, **rules)
        for name in CASES["players"]:
            self._add("players", name)
        for name in CASES["places"]:
            self._add("places", name)
        self.ids["N"] = canonical_id(None)
        with app.state.database.write() as connection:
            store.add(
                connection,
                "player",
                self.ids["N"],
                {"name": "Anonymous player", "is_anonymous": True},
                STAMP,
            )
            made = [self._play(connection, play) for play in CASES["plays"]]
        for play_id, play in zip(made, CASES["plays"], strict=True):
            if "then" in play:
                assert client.delete(f"/api/v1/plays/{play_id}?version=1").status_code == 204
            if play.get("then") == "restore":
                assert client.post(f"/api/v1/bin/{play_id}/restore").status_code == 200

    def _add(self, kind: str, name: str, **more: Any) -> None:
        response = self.client.post(f"/api/v1/{kind}", json={"name": name} | more)
        assert response.status_code == 201, response.text
        self.ids[name] = response.json()["id"]

    def _play(self, connection: Any, play: dict[str, Any]) -> str:
        play_id = canonical_id(None)
        store.add_play(
            connection,
            play_id,
            {
                "game_id": self.ids[play["game"]],
                "place_id": self.ids.get(play["place"]),
                "played_on": play["day"],
                "ignored": play.get("ignored", False),
            },
            STAMP,
        )
        for position, (who, text, winner, *team) in enumerate(play["seats"]):
            score = scores.parse(text)
            seat = {
                "position": position,
                "player_id": self.ids.get(who),
                "score_text": score.text,
                "score_total": score.total,
                "winner": winner,
                "team": team[0] if team else None,
            }
            store.add_seat(connection, canonical_id(None), play_id, seat)
        for name in play.get("expansions", []):
            store.add_expansion(connection, play_id, self.ids[name], None)
        return play_id

    def get(self, path: str, chosen: dict[str, str] | None = None, **more: str) -> Any:
        params = dict(more)
        for key, value in (chosen or {}).items():
            name = {"place": "place_id", "game": "game_id"}.get(key, key)
            params[name] = value if key == "year" else self.ids[value]
        response = self.client.get(f"/api/v1/{path}", params=params)
        assert response.status_code == 200, response.text
        return response.json()


@pytest.fixture
def history(client: TestClient, app: FastAPI, account: Account) -> History:
    return History(client, app)


def rows(people: list[dict[str, Any]]) -> list[list[Any]]:
    for person in people:
        if person["counted"]:
            assert person["win_rate"] == pytest.approx(person["wins"] / person["counted"])
        else:
            assert person["win_rate"] is None
    return [[p["name"], p["plays"], p["counted"], p["wins"]] for p in people]


def test_the_overview(history: History) -> None:
    expected = CASES["overview"]
    found = history.get("statistics")
    assert found["plays"] == expected["plays"]
    assert [[g["name"], g["plays"], g["last_played_on"]] for g in found["games"]] == expected[
        "games"
    ]
    assert rows(found["people"]) == expected["people"]
    assert history.get("statistics", {"year": "2025"})["plays"] == expected["plays_in_2025"]


@pytest.mark.parametrize(
    "case", CASES["game_statistics"], ids=lambda c: f"{c['game']}-{c['filter']}"
)
def test_a_game(history: History, case: dict[str, Any]) -> None:
    found = history.get(f"statistics/games/{history.ids[case['game']]}", case["filter"])
    assert (found["plays"], found["last_played_on"]) == (case["plays"], case["last"])
    assert rows(found["people"]) == case["people"]
    assert found["best"] == case["best"]
    if case["average"] is None:
        assert found["average"] is None
    else:
        total, count = case["average"]
        assert found["average"] == pytest.approx(total / count, abs=1e-9)


@pytest.mark.parametrize(
    "case", CASES["person_statistics"], ids=lambda c: f"{c['person']}-{c['filter']}"
)
def test_a_person(history: History, case: dict[str, Any]) -> None:
    found = history.get(f"statistics/people/{history.ids[case['person']]}", case["filter"])
    assert [found["plays"], found["counted"], found["wins"]] == [
        case["plays"],
        case["counted"],
        case["wins"],
    ]
    assert (found["win_rate"] is None) == (case["counted"] == 0)
    assert [[g["name"], g["plays"]] for g in found["games"]] == case["games"]


_FIGURES = (
    "counted",
    "a_wins",
    "b_wins",
    "shared",
    "neither",
    "without_winner",
    "co_operative_left_out",
)


@pytest.mark.parametrize(
    "case", CASES["head_to_head"], ids=lambda c: f"{c['a']}-{c['b']}-{c['filter']}"
)
def test_two_people(history: History, case: dict[str, Any]) -> None:
    a, b = history.ids[case["a"]], history.ids[case["b"]]
    found = history.get("statistics/head-to-head", case["filter"], a=a, b=b)
    assert {name: found[name] for name in _FIGURES} == {name: case[name] for name in _FIGURES}
    assert found["counted"] == (
        found["a_wins"] + found["b_wins"] - found["shared"] + found["neither"]
    )
    swapped = history.get("statistics/head-to-head", case["filter"], a=b, b=a)
    assert (swapped["a_wins"], swapped["b_wins"]) == (found["b_wins"], found["a_wins"])
    for name in ("counted", "shared", "neither", "without_winner", "co_operative_left_out"):
        assert swapped[name] == found[name]


def test_a_changed_rule_changes_best_and_no_win(history: History) -> None:
    high = history.ids["High"]
    before = history.get(f"statistics/games/{high}")
    response = history.client.patch(
        f"/api/v1/games/{high}", json={"version": 1, "highest_wins": False}
    )
    assert response.status_code == 200
    after = history.get(f"statistics/games/{high}")
    assert after["best"] == 0
    assert after["people"] == before["people"]


def test_the_history_agrees(history: History) -> None:
    [item] = history.get("history", expansion_id=history.ids["Extra"])["items"]
    assert item["played_on"] == "2025-05-01"
    [two_nameless] = [
        item for item in history.get("history")["items"] if item["played_on"] == "2025-05-02"
    ]
    assert two_nameless["player_count"] == 3


def test_what_is_refused(history: History) -> None:
    one = history.ids["One"]
    client = history.client
    same = client.get("/api/v1/statistics/head-to-head", params={"a": one, "b": one})
    assert same.json()["detail"]["code"] == "same_person"
    for path in (f"statistics/people/{history.ids['N']}", "statistics/games/x"):
        assert client.get(f"/api/v1/{path}").status_code == 404
    assert client.get("/api/v1/statistics", params={"year": "x"}).status_code == 422
    client.cookies.clear()
    assert client.get("/api/v1/statistics").status_code == 401
