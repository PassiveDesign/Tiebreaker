"""Correcting a play, and a correction made from an old version."""

# A cell's address, such as "0.0.0.0", is not an address of the network.
# ruff: noqa: S104

from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from tests import exports
from tests.conftest import Account
from tests.exports import uid
from tests.household import House, correction
from tests.sheet_plays import Table, cells_of, scores_of
from tests.test_import import dump
from tests.test_import_api import send


@pytest.fixture
def house(client: TestClient, account: Account) -> House:
    return House(client, exports.everything())


def case(app: FastAPI, house: House, number: int) -> dict[str, Any]:
    with app.state.database.read() as connection:
        play_id = connection.execute(
            "SELECT entity_id FROM import_links WHERE source_uuid = ?", (uid("play", number),)
        ).fetchone()[0]
    return house.play(play_id)


def put(house: House, play: dict[str, Any], **over: Any) -> Any:
    return house.client.put(f"/api/v1/plays/{play['id']}", json=correction(play, **over))


def corrected(house: House, play: dict[str, Any], **over: Any) -> dict[str, Any]:
    response = put(house, play, **over)
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()["play"]
    return body


def seats(play: dict[str, Any], *changes: dict[str, Any]) -> list[dict[str, Any]]:
    """The seats of a play as a correction names them, each with its changes."""
    held: list[dict[str, Any]] = correction(play)["players"]
    return [seat | (changes[n] if n < len(changes) else {}) for n, seat in enumerate(held)]


def test_each_field(app: FastAPI, house: House) -> None:
    play = case(app, house, 1)
    after = corrected(
        house,
        play,
        game_id=house.ids["Example Game 2"],
        place_id=house.ids["Place Two"],
        duration_minutes=10,
        comments="Changed",
        winner_note="more coins",
        ignored=True,
        expansions=[house.ids["Example Expansion"]],
        players=seats(
            play,
            {"score_text": "2+3", "team": "Red", "role": "Scout", "start_player": True},
            {"player_id": house.ids["Player Three"], "new_to_game": True, "winner": True},
        ),
    )
    assert after["version"] == play["version"] + 1
    assert (after["game_id"], after["place_id"]) == (
        house.ids["Example Game 2"],
        house.ids["Place Two"],
    )
    assert (after["duration_minutes"], after["comments"], after["winner_note"]) == (
        10,
        "Changed",
        "more coins",
    )
    assert after["ignored"] and after["uses_teams"]
    assert [item["game_id"] for item in after["expansions"]] == [house.ids["Example Expansion"]]
    first, second = after["players"]
    assert (first["score_text"], first["score_total"], first["team"]) == ("2+3", 5, "Red")
    assert (first["role"], first["start_player"], second["new_to_game"]) == ("Scout", True, True)
    assert second["player_id"] == house.ids["Player Three"]
    assert [first["id"], second["id"]] == [seat["id"] for seat in play["players"]]
    # Nothing outside the body moves.
    for name in ("entered_at", "played_at", "bgg_play_id", "scoring_setting", "online"):
        assert after[name] == play[name]


def test_a_filled_sheet_keeps_its_cells(app: FastAPI, house: House) -> None:
    play = case(app, house, 15)
    assert play["cells"]
    noted = corrected(house, play, comments="A note")
    assert noted["cells"] == play["cells"]
    assert noted["sheet_version_id"] == play["sheet_version_id"]
    assert noted["manual_winner"] == play["manual_winner"]
    first, second = seats(noted)
    alone = corrected(house, noted, players=[first])
    assert alone["cells"] == [
        cell for cell in play["cells"] if cell["play_player_id"] == first["seat_id"]
    ]


def test_seats_swapped_and_a_new_one(app: FastAPI, house: House) -> None:
    play = case(app, house, 15)
    first, second = seats(play)
    added = second | {"seat_id": None, "player_id": house.ids["Player Three"], "winner": False}
    after = corrected(house, play, players=[second, added, first])
    assert [seat["position"] for seat in after["players"]] == [0, 1, 2]
    assert [seat["id"] for seat in after["players"]][::2] == [second["seat_id"], first["seat_id"]]
    assert after["cells"] == play["cells"]


def test_the_day_changed_clears_the_time(app: FastAPI, house: House) -> None:
    play = case(app, house, 1)
    assert play["played_at"]
    after = corrected(house, play, played_on="2021-05-05")
    assert (after["played_on"], after["played_at"]) == ("2021-05-05", None)
    assert after["entered_at"] == play["entered_at"]


def test_a_note_leaves_what_was_recorded(app: FastAPI, house: House) -> None:
    # Case 14: a recorded winner without the best score, and marked as chosen by hand.
    play = case(app, house, 14)
    assert play["manual_winner"]
    assert corrected(house, play, comments="x")["manual_winner"]
    # Case 6 was marked by hand although nothing says otherwise.
    loss = case(app, house, 6)
    assert corrected(house, loss, comments="x")["manual_winner"]


def test_an_overruled_winner(app: FastAPI, house: House) -> None:
    play = case(app, house, 116)
    assert not play["manual_winner"]
    after = corrected(house, play, players=seats(play, {"winner": False}, {"winner": True}))
    assert after["manual_winner"]
    assert [seat["winner"] for seat in after["players"]] == [False, True]


def test_counting_again(app: FastAPI, house: House) -> None:
    play = case(app, house, 7)
    assert play["ignored"]
    assert not corrected(house, play, ignored=False)["ignored"]


def test_nothing_changed_writes_nothing(app: FastAPI, house: House) -> None:
    for number in (1, 8, 9, 12, 15, 119):
        play = case(app, house, number)
        before = dump(app.state.database)
        assert corrected(house, play) == play
        after = dump(app.state.database)
        before.pop("sessions"), after.pop("sessions")
        assert after == before


def test_the_stale_reply(app: FastAPI, house: House) -> None:
    play = case(app, house, 1)
    corrected(house, play, comments="Theirs", duration_minutes=5)
    before = dump(app.state.database)["plays"]
    response = put(house, play, comments="Mine")
    assert response.status_code == 409
    detail = response.json()["detail"]
    assert (detail["code"], detail["message"]) == (
        "stale_version",
        "Someone else changed this first",
    )
    assert detail["current"]["play"]["comments"] == "Theirs"
    assert detail["current"]["names"]["games"]
    assert detail["yours"]["comments"] == "Mine"
    assert detail["conflicts"] == [
        {"field": "duration_minutes", "current": 5, "yours": 45},
        {"field": "comments", "current": "Theirs", "yours": "Mine"},
    ]
    assert dump(app.state.database)["plays"] == before


def test_stale_because_deleted(app: FastAPI, house: House) -> None:
    play = case(app, house, 1)
    assert house.client.delete(f"/api/v1/plays/{play['id']}?version=1").status_code == 204
    response = put(house, play)
    assert response.json()["detail"]["code"] == "stale_version"
    assert response.json()["detail"]["current"]["play"]["deleted_at"]


def test_what_is_refused(app: FastAPI, house: House) -> None:
    play = case(app, house, 1)
    first, second = seats(play)
    cases: list[tuple[dict[str, Any], str]] = [
        ({"game_id": "x"}, "unknown_id"),
        ({"place_id": "x"}, "unknown_id"),
        ({"expansions": ["x"]}, "unknown_id"),
        ({"expansions": [play["game_id"]]}, "bad_expansion"),
        ({"players": [first, second | {"player_id": None}]}, "unknown_id"),
        ({"players": [first, second | {"seat_id": "x"}]}, "unknown_id"),
        ({"players": [first, first]}, "unknown_id"),
        ({"players": [first, second | {"player_id": first["player_id"]}]}, "repeated_player"),
    ]
    for over, code in cases:
        response = put(house, play, **over)
        assert (response.status_code, response.json()["detail"]["code"]) == (422, code), over
    body = correction(play)
    del body["ignored"]
    assert house.client.put(f"/api/v1/plays/{play['id']}", json=body).status_code == 422
    assert put(house, play | {"id": "nothing"}).status_code == 404
    assert house.play(play["id"]) == play


def test_a_player_already_there_twice_may_stay(app: FastAPI, house: House) -> None:
    # Two nameless seats, and a play whose seat names nobody.
    nameless = case(app, house, 9)
    assert corrected(house, nameless, comments="x")["comments"] == "x"
    nobody = case(app, house, 20)
    assert None in [seat["player_id"] for seat in nobody["players"]]
    assert corrected(house, nobody, comments="x")["comments"] == "x"


def test_a_new_play_names_nobody_twice(house: House) -> None:
    player = house.ids["Player One"]
    body = {
        "game_id": house.ids["Example Game 1"],
        "played_on": "2026-01-01",
        "players": [{"player_id": player}, {"player_id": player}],
    }
    response = house.client.post("/api/v1/plays", json=body)
    assert response.json()["detail"]["code"] == "repeated_player"
    body["players"] = [{"player_id": house.ids["Anonymous player"]}] * 2
    assert house.client.post("/api/v1/plays", json=body).status_code == 201
    assert send(house.client, exports.everything()).status_code == 200


@pytest.fixture
def table(client: TestClient, account: Account) -> Table:
    return Table(client)


def recorded(app: FastAPI, table: Table) -> dict[str, Any]:
    """Cells that add up to 27 for both, under a sum as written and under another score."""
    cells = {"0.0.0.0": "27"}
    play = table.record(cells, cells)
    with app.state.database.write() as connection:
        for seat, text, total in zip(play["players"], ("23+4", "30"), (27, 30), strict=True):
            connection.execute(
                "UPDATE play_players SET score_text = ?, score_total = ? WHERE id = ?",
                (text, total, seat["id"]),
            )
    return shown(table, play["id"])


def shown(table: Table, play_id: str) -> dict[str, Any]:
    play: dict[str, Any] = table.client.get(f"/api/v1/plays/{play_id}").json()["play"]
    return play


def send_correction(table: Table, play: dict[str, Any], **over: Any) -> dict[str, Any]:
    response = table.client.put(f"/api/v1/plays/{play['id']}", json=correction(play, **over))
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()["play"]
    return body


def with_cells(play: dict[str, Any], *cells: dict[str, str] | None) -> list[dict[str, Any]]:
    return [
        seat | ({} if mine is None else {"cells": mine})
        for seat, mine in zip(correction(play)["players"], cells, strict=True)
    ]


@pytest.mark.parametrize("sent", [True, False], ids=["cells-unchanged", "cells-left-out"])
def test_a_note_keeps_scores_that_differ_from_their_cells(
    app: FastAPI, table: Table, sent: bool
) -> None:
    play = recorded(app, table)
    cells = (cells_of(play, 0), cells_of(play, 1)) if sent else (None, None)
    after = send_correction(table, play, comments="A note", players=with_cells(play, *cells))
    assert after["comments"] == "A note"
    assert scores_of(after) == [("23+4", 27), ("30", 30)]
    for name in ("players", "cells", "manual_winner"):
        assert after[name] == play[name], name


def test_a_changed_cell_changes_only_its_seat(app: FastAPI, table: Table) -> None:
    play = recorded(app, table)
    changed = send_correction(table, play, players=with_cells(play, {"0.0.0.0": "40"}, None))
    assert scores_of(changed) == [("40", 40), ("30", 30)]
    assert cells_of(changed, 1) == {"0.0.0.0": "27"}
    cleared = send_correction(table, changed, players=with_cells(changed, {}, None))
    assert scores_of(cleared) == [(None, None), ("30", 30)]
    assert cells_of(cleared, 0) == {}


def test_a_correction_keeps_the_scoring_times(table: Table) -> None:
    play = table.record(
        None, None, started_at="2026-01-01T09:00:00Z", entered_at="2026-01-01T10:00:00Z"
    )
    after = send_correction(table, play, comments="x", played_on="2025-12-30")
    for name in ("started_at", "finished_at", "entered_at"):
        assert after[name] == play[name], name


def test_a_new_seat_and_repeats(app: FastAPI, table: Table) -> None:
    play = recorded(app, table)
    third = table.client.post("/api/v1/players", json={"name": "Player Three"}).json()["id"]
    new = correction(play)["players"][0] | {
        "seat_id": None,
        "player_id": third,
        "score_text": "999",
        "cells": {"0.0.2.1": "8"},
        "winner": False,
    }
    after = send_correction(
        table, play, players=[*correction(play)["players"], new], sheet_repeats={"0.0.2": 2}
    )
    assert scores_of(after) == [("23+4", 27), ("30", 30), ("8", 8)]
    assert after["sheet_repeats"] == {"0.0.2": 2}
    assert send_correction(table, after)["sheet_repeats"] == {"0.0.2": 2}


def test_a_stale_reply_names_the_changed_cells(app: FastAPI, table: Table) -> None:
    play = recorded(app, table)
    send_correction(table, play, comments="first")
    body = correction(play, players=with_cells(play, {"0.0.0.0": "1"}, None))
    response = table.client.put(f"/api/v1/plays/{play['id']}", json=body)
    detail = response.json()["detail"]
    assert response.status_code == 409
    assert {item["field"] for item in detail["conflicts"]} == {"comments", "players"}
    assert detail["yours"]["players"][0]["cells"] == {"0.0.0.0": "1"}
    assert detail["yours"]["players"][1]["cells"] == {"0.0.0.0": "27"}


def test_cells_need_a_sheet(table: Table) -> None:
    play = table.record(None, None, sheet_version_id=None)
    body = correction(play, players=with_cells(play, {"0.0.0.0": "1"}, None))
    response = table.client.put(f"/api/v1/plays/{play['id']}", json=body)
    assert response.json()["detail"]["code"] == "bad_cell"
