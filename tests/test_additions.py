"""Adding offline (hard problem 7): sent twice or cut off, each thing is added once."""

from typing import Any
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from tests.conftest import PASSPHRASE, Account, FakeClock
from tests.two_phones import add
from tiebreaker import bin as deleted_plays
from tiebreaker.api import additions as module
from tiebreaker.api import records

Json = dict[str, Any]
PATH = "/api/v1/sync/additions"
SENT = "2026-01-01T12:00:00Z"


def entry(kind: str, data: Json, record_id: str | None = None) -> Json:
    return {"type": kind, "id": record_id or str(uuid4()), "data": data}


def evening(guest_name: str = "Visitor", **over: Any) -> list[Json]:
    """A new game, guest and place, and the play that names them."""
    game = entry("game", {"name": "Example Game"})
    guest = entry("player", {"name": guest_name})
    place = entry("place", {"name": "Example Place"})
    play = entry(
        "play",
        {
            "game_id": game["id"],
            "place_id": place["id"],
            "played_on": "2026-01-01",
            "entered_at": "2026-01-01T10:00:00Z",
            "players": [{"player_id": guest["id"], "score_text": "4+1", "winner": True}],
        }
        | over,
    )
    return [game, guest, place, play]


def post(client: TestClient, user_id: str, entries: list[Json], sent_at: str = SENT) -> Any:
    body = {"user_id": user_id, "sent_at": sent_at, "entries": entries}
    return client.post(PATH, json=body)


def send(client: TestClient, user_id: str, entries: list[Json], **over: Any) -> list[Json]:
    response = post(client, user_id, entries, **over)
    assert response.status_code == 200, response.text
    results: list[Json] = response.json()["results"]
    assert [item["id"] for item in results] == [item["id"] for item in entries]
    return results


def statuses(results: list[Json]) -> list[str]:
    return [item["status"] for item in results]


def counts(app: FastAPI) -> list[int]:
    with app.state.database.read() as connection:
        return [
            connection.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]  # noqa: S608
            for table in ("games", "players", "places", "plays", "play_players")
        ]


def play_of(client: TestClient, play_id: str) -> Json:
    response = client.get(f"/api/v1/plays/{play_id}")
    assert response.status_code == 200, response.text
    play: Json = response.json()["play"]
    return play


def test_records_then_the_play_that_names_them_each_once(
    app: FastAPI, client: TestClient, account: Account
) -> None:
    entries = evening()
    assert statuses(send(client, account.user_id, entries)) == ["added"] * 4
    stored = counts(app)
    assert stored == [1, 1, 1, 1, 1]
    assert statuses(send(client, account.user_id, entries)) == ["already"] * 4
    assert counts(app) == stored
    play = play_of(client, entries[3]["id"])
    assert (play["players"][0]["score_total"], play["entered_at"]) == (5, "2026-01-01 10:00:00")


def test_a_resend_is_known_after_deletion_and_purge(
    app: FastAPI, client: TestClient, account: Account, clock: FakeClock
) -> None:
    entries = evening()
    send(client, account.user_id, entries)
    assert client.delete(f"/api/v1/plays/{entries[3]['id']}?version=1").status_code == 204
    assert statuses(send(client, account.user_id, entries)) == ["already"] * 4
    clock.advance(days=31)
    deleted_plays.purge(app.state.database, clock.now())
    client.cookies.clear()
    client.post("/api/v1/session", json={"username": "first", "password": PASSPHRASE})
    assert statuses(send(client, account.user_id, entries)) == ["already"] * 4


def test_one_bad_entry_does_not_stop_the_others(
    app: FastAPI, client: TestClient, account: Account
) -> None:
    bad = [entry("place", {"name": ""}), entry("sheet", {})]
    results = send(client, account.user_id, [bad[0], *evening(), bad[1]])
    assert statuses(results) == ["refused", *["added"] * 4, "refused"]
    assert (results[0]["code"], results[0]["errors"][0]["field"]) == ("invalid", "name")
    assert results[-1]["code"] == "unknown_type"


def test_a_play_waits_for_a_refused_guest(
    app: FastAPI, client: TestClient, account: Account
) -> None:
    results = send(client, account.user_id, evening(guest_name=""))
    assert statuses(results) == ["added", "refused", "added", "failed"]
    assert results[3]["code"] == "waiting_for_record"
    assert counts(app)[3] == 0


def test_a_play_that_cannot_be_is_refused_with_the_reason(
    client: TestClient, account: Account
) -> None:
    [play] = evening()[3:]
    [result] = send(client, account.user_id, [play])
    assert (result["status"], result["code"]) == ("refused", "unknown_id")


def test_a_crash_keeps_what_came_before(
    app: FastAPI, client: TestClient, account: Account, monkeypatch: pytest.MonkeyPatch
) -> None:
    entries = evening()
    real = records.add_record

    def crash(kind: Any, body: Any, writer: Any) -> Any:
        if kind == "place":
            real(kind, body, writer)
            raise RuntimeError("half way")
        return real(kind, body, writer)

    monkeypatch.setattr(module, "add_record", crash)
    results = send(client, account.user_id, entries)
    assert statuses(results) == ["added", "added", "failed", "failed"]
    assert counts(app) == [1, 1, 0, 0, 0]
    monkeypatch.setattr(module, "add_record", real)
    assert statuses(send(client, account.user_id, entries)) == ["already"] * 2 + ["added"] * 2


@pytest.mark.parametrize("online_first", [True, False], ids=["online-first", "phone-first"])
def test_the_player_of_a_login_made_twice_is_one(
    app: FastAPI, client: TestClient, account: Account, online_first: bool
) -> None:
    mine = evening("Me")
    mine[1]["data"]["user_id"] = account.user_id
    if online_first:
        first = add(client, "players", "Me", user_id=account.user_id)
    else:
        first = mine[1]["id"]
    assert statuses(send(client, account.user_id, mine)) == ["added"] * 4
    other = evening("Me")
    other[1]["data"]["user_id"] = account.user_id
    assert statuses(send(client, account.user_id, other)) == ["added"] * 4
    for entries in (mine, other):
        assert play_of(client, entries[3]["id"])["players"][0]["player_id"] == first
    players = client.get("/api/v1/records").json()["players"]
    assert [item["id"] for item in players] == [first]


def test_two_guests_of_one_name_stay_two(
    client: TestClient, account: Account, app: FastAPI
) -> None:
    send(client, account.user_id, evening())
    send(client, account.user_id, evening())
    assert counts(app)[1] == 2


def test_only_the_person_who_queued_it_can_send_it(
    app: FastAPI, client: TestClient, account: Account
) -> None:
    response = post(client, str(uuid4()), evening())
    assert (response.status_code, response.json()["detail"]["code"]) == (409, "wrong_person")
    assert counts(app) == [0] * 5


def test_the_limits(client: TestClient, account: Account) -> None:
    for entries in ([], [entry("place", {"name": "x"}) for _ in range(101)]):
        assert post(client, account.user_id, entries).status_code == 422
    assert post(client, account.user_id, evening(), sent_at="2026-01-01").status_code == 422


@pytest.mark.parametrize(
    "sent_at,entered",
    [
        ("2026-01-01T11:00:00Z", "2026-01-01 11:00:00"),
        ("2026-01-01T13:00:00Z", "2026-01-01 09:00:00"),
    ],
    ids=["phone-an-hour-behind", "phone-an-hour-ahead"],
)
def test_a_wrong_clock_is_corrected(
    client: TestClient, account: Account, sent_at: str, entered: str
) -> None:
    entries = evening(started_at="2026-01-01T09:30:00Z")
    send(client, account.user_id, entries, sent_at=sent_at)
    assert play_of(client, entries[3]["id"])["entered_at"] == entered


def test_an_expired_session_writes_nothing_until_signed_in_again(
    app: FastAPI, client: TestClient, account: Account, clock: FakeClock
) -> None:
    entries = evening()
    clock.advance(days=31)
    assert post(client, account.user_id, entries).status_code == 401
    assert counts(app) == [0] * 5
    client.cookies.clear()
    client.post("/api/v1/session", json={"username": "first", "password": PASSPHRASE})
    assert statuses(send(client, account.user_id, entries)) == ["added"] * 4
    assert statuses(send(client, account.user_id, entries)) == ["already"] * 4
    assert counts(app) == [1] * 5
