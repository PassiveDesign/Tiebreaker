"""Delete, undo, the bin and the purge."""

from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from tests import exports
from tests.conftest import PASSPHRASE, Account, FakeClock
from tests.exports import uid
from tests.household import House
from tests.test_import_api import preview, send
from tiebreaker import bin as deleted_plays


@pytest.fixture
def house(client: TestClient, account: Account) -> House:
    return House(client, exports.everything())


def sign_in_again(house: House) -> None:
    """A month passes in these tests, and the session with it."""
    house.client.cookies.clear()
    body = {"username": "first", "password": PASSPHRASE}
    assert house.client.post("/api/v1/session", json=body).status_code == 200


def a_play(house: House, day: str) -> dict[str, Any]:
    [item] = [item for item in house.listed() if item["played_on"] == day]
    return house.play(item["id"])


def delete(house: House, play: dict[str, Any]) -> Any:
    return house.client.delete(f"/api/v1/plays/{play['id']}?version={play['version']}")


def binned(house: House) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = house.client.get("/api/v1/bin").json()["items"]
    return items


def test_delete_list_and_bring_back(house: House, clock: FakeClock) -> None:
    play = a_play(house, "2020-01-15")
    total = len(house.listed())
    assert delete(house, play).status_code == 204
    assert len(house.listed()) == total - 1
    [item] = binned(house)
    assert (item["id"], item["game"], item["played_on"]) == (
        play["id"],
        "Example Game 1",
        "2020-01-15",
    )
    assert (item["deleted_at"], item["expires_at"]) == (
        "2026-01-01T12:00:00Z",
        "2026-01-31T12:00:00Z",
    )
    again = delete(house, play)
    assert again.json()["detail"]["code"] == "stale_version"
    assert again.json()["detail"]["yours"] is None
    clock.advance(minutes=1)
    back = house.client.post(f"/api/v1/bin/{play['id']}/restore")
    assert back.status_code == 200, back.text
    after = back.json()["play"]
    assert after["version"] == play["version"] + 2
    for name in ("version", "updated_at"):
        del after[name], play[name]
    assert after == play
    assert binned(house) == []
    assert house.client.post(f"/api/v1/bin/{play['id']}/restore").status_code == 404


def test_an_old_version_cannot_delete(house: House) -> None:
    play = a_play(house, "2020-01-15")
    assert delete(house, play | {"version": 7}).status_code == 409
    assert delete(house, play | {"id": "nothing"}).status_code == 404
    assert house.play(play["id"])["deleted_at"] is None


def test_kept_29_days_and_gone_after_31(app: FastAPI, house: House, clock: FakeClock) -> None:
    play = a_play(house, "2020-01-15")
    delete(house, play)
    clock.advance(days=29)
    assert deleted_plays.purge(app.state.database, clock.now()) == 0
    clock.advance(days=2)
    assert deleted_plays.purge(app.state.database, clock.now()) == 1
    sign_in_again(house)
    assert binned(house) == []
    assert house.client.get(f"/api/v1/plays/{play['id']}").status_code == 404
    with app.state.database.read() as connection:
        for table in ("play_players", "score_entries", "play_originals"):
            assert not connection.execute(
                f"SELECT 1 FROM {table} WHERE play_id = ?",  # noqa: S608
                (play["id"],),
            ).fetchone()
        ops = connection.execute(
            "SELECT op FROM changes WHERE entity_id = ?", (play["id"],)
        ).fetchall()
        assert [row[0] for row in ops] == ["delete"]
        kept = connection.execute(
            "SELECT COUNT(*) FROM history WHERE entity_id = ?", (play["id"],)
        ).fetchone()[0]
    assert kept == 2


@pytest.mark.parametrize("purged", [False, True])
def test_an_import_does_not_bring_it_back(
    app: FastAPI, house: House, clock: FakeClock, purged: bool
) -> None:
    # Case 1 is also listed in the file as deleted in BG Stats.
    play = a_play(house, "2020-01-01")
    delete(house, play)
    if purged:
        clock.advance(days=31)
        assert deleted_plays.purge(app.state.database, clock.now()) == 1
        sign_in_again(house)
    for data in (exports.everything(), exports.later()):
        shown = preview(house.client, data)
        assert shown["counts"]["play"]["deleted_here"] == 1
        assert uid("play", 1) not in [item["uuid"] for item in shown["changed"]]
        assert shown["deleted_objects"]["Play"]["here"] == 0
    assert send(house.client, exports.everything()).status_code == 200
    assert "2020-01-01" not in [item["played_on"] for item in house.listed()]


def test_a_flagged_play_can_be_purged(app: FastAPI, house: House, clock: FakeClock) -> None:
    play = a_play(house, "2020-01-15")
    other = a_play(house, "2020-01-14")
    first, second = sorted((play["id"], other["id"]))
    with app.state.database.write() as connection:
        connection.execute(
            "INSERT INTO duplicates (id, first_id, second_id, created_at, updated_at)"
            " VALUES ('flag', ?, ?, 'now', 'now')",
            (first, second),
        )
    delete(house, play)
    clock.advance(days=31)
    assert deleted_plays.purge(app.state.database, clock.now()) == 1


def test_a_purged_id_is_not_a_new_play(app: FastAPI, house: House, clock: FakeClock) -> None:
    body = {
        "id": "11111111-1111-4111-8111-111111111111",
        "game_id": house.ids["Example Game 1"],
        "played_on": "2026-01-01",
        "players": [{"player_id": house.ids["Player One"]}],
    }
    made = house.client.post("/api/v1/plays", json=body).json()["play"]
    delete(house, made)
    assert house.client.post("/api/v1/plays", json=body).status_code == 200
    clock.advance(days=31)
    deleted_plays.purge(app.state.database, clock.now())
    sign_in_again(house)
    response = house.client.post("/api/v1/plays", json=body)
    assert (response.status_code, response.json()["detail"]["code"]) == (410, "gone")
