"""Adding, renaming and joining games, players and places."""

import json
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from tests import exports
from tests.conftest import PASSPHRASE, Account, claim
from tests.exports import score, uid
from tests.household import House
from tests.test_import_api import preview, send


def data() -> exports.Json:
    def play(number: int, game: int, players: list[exports.Json], **over: Any) -> Any:
        return exports.play(number, game, f"2025-01-{number:02d}", players, **over)

    filled = exports.sheet(
        [exports.section(10, [exports.row("Line", 11, {uid("player", 1): "4"})])]
    )
    other = exports.sheet(
        [exports.section(20, [exports.row("Other", 21, {uid("player", 1): "4"})])]
    )
    used = [{"gameRefId": 3, "bggId": 0}]
    return exports.export(
        games=[
            exports.game(1, "Kept", bggId=0),
            exports.game(2, "Copy"),
            exports.game(3, "Extra", isExpansion=1),
            exports.game(4, "Extra Too", isExpansion=1),
        ],
        players=[exports.player(n, f"Person {n}") for n in (1, 2, 3)]
        + [exports.player(4, "Anonymous player", isAnonymous=True)],
        places=[exports.place(1, "Home"), exports.place(2, "Home Again")],
        plays=[
            play(1, 1, [score(1, "4", True), score(2, "3")], scoresheet=filled),
            play(2, 2, [score(1, "4", True)], scoresheet=other, locationRefId=2),
            play(3, 2, [score(3, "1")], expansionPlays=used),
            play(4, 1, [score(2, "1")], expansionPlays=used + [{"gameRefId": 4, "bggId": 0}]),
        ],
    )


def more() -> exports.Json:
    """A later file: one more play, of the records that are joined away."""
    later = data()
    later["plays"].append(exports.play(9, 2, "2025-02-01", [score(3, "7", True)], locationRefId=2))
    return later


@pytest.fixture
def house(client: TestClient, account: Account) -> House:
    return House(client, data())


def record(house: House, kind: str, name: str) -> dict[str, Any]:
    [found] = [
        item for item in house.client.get("/api/v1/records").json()[kind] if item["name"] == name
    ]
    return dict(found)


def effect(house: House, kind: str, source: str, into: str) -> dict[str, Any]:
    response = house.client.get(
        f"/api/v1/{kind}/{house.ids[source]}/join", params={"into": house.ids[into]}
    )
    assert response.status_code == 200, response.text
    return dict(response.json())


def join(house: House, kind: str, source: str, into: str, **over: Any) -> Any:
    body = {
        "into": house.ids[into],
        "version": record(house, kind, source)["version"],
        "into_version": record(house, kind, into)["version"],
    } | over
    return house.client.post(f"/api/v1/{kind}/{house.ids[source]}/join", json=body)


def sound(app: FastAPI) -> None:
    with app.state.database.read() as connection:
        assert connection.execute("PRAGMA foreign_key_check").fetchall() == []


def replayed(client: TestClient) -> dict[str, set[str]]:
    """The live records, from the feed alone."""
    live: dict[str, set[str]] = {}
    for item in client.get("/api/v1/sync", params={"limit": 500}).json()["changes"]:
        records = live.setdefault(item["type"], set())
        (records.discard if item["op"] == "delete" else records.add)(item["id"])
    return live


def test_games(app: FastAPI, house: House) -> None:
    shown = effect(house, "games", "Copy", "Kept")
    assert (shown["plays"], shown["as_expansion"], shown["sheets"]) == (2, 0, 1)
    assert shown["can_join"]
    done = join(house, "games", "Copy", "Kept")
    assert done.status_code == 200, done.text
    assert done.json()["plays"] == shown["plays"]
    kept = record(house, "games", "Kept")
    assert (kept["plays"], kept["bgg_id"], kept["bgg_year"]) == (4, 102, 2002)
    assert "Copy" not in [
        item["name"] for item in house.client.get("/api/v1/records").json()["games"]
    ]
    with app.state.database.read() as connection:
        sheets = connection.execute(
            "SELECT name, is_usual, game_id FROM sheets ORDER BY name"
        ).fetchall()
        left = connection.execute(
            "SELECT merged_into, deleted_at FROM games WHERE name = 'Copy'"
        ).fetchone()
    assert [tuple(row) for row in sheets] == [
        ("Sheet 1", 1, kept["id"]),
        ("Sheet 1 (Copy)", 0, kept["id"]),
    ]
    assert left["merged_into"] == kept["id"] and left["deleted_at"]
    assert replayed(house.client)["game"] == {
        item["id"] for item in house.client.get("/api/v1/records").json()["games"]
    }
    sound(app)


def test_a_game_never_becomes_its_own_expansion(app: FastAPI, house: House) -> None:
    # Play 3 is of "Copy" with "Extra"; joining "Extra" into "Copy" drops it there.
    shown = effect(house, "games", "Extra", "Copy")
    assert (shown["plays"], shown["as_expansion"], shown["own_expansion"]) == (2, 2, 1)
    assert join(house, "games", "Extra", "Copy").status_code == 200
    assert record(house, "games", "Copy")["as_expansion"] == 1
    sound(app)


def test_one_expansion_joined_with_another(app: FastAPI, house: House) -> None:
    assert join(house, "games", "Extra Too", "Extra").status_code == 200
    assert record(house, "games", "Extra")["as_expansion"] == 2
    # A later file holds both in one play, and still offers nothing.
    assert preview(house.client, data())["changed"] == []
    assert send(house.client, more()).status_code == 201
    sound(app)


def test_players_and_places(app: FastAPI, house: House) -> None:
    shown = effect(house, "players", "Person 3", "Person 1")
    assert (shown["plays"], shown["same_play"], shown["can_join"]) == (1, 0, True)
    assert join(house, "players", "Person 3", "Person 1").status_code == 200
    assert record(house, "players", "Person 1")["plays"] == 3
    assert join(house, "places", "Home Again", "Home").status_code == 200
    assert record(house, "places", "Home")["plays"] == 4
    sound(app)


@pytest.mark.parametrize(
    ("kind", "source", "into"),
    [
        ("games", "Copy", "Kept"),
        ("players", "Person 3", "Person 1"),
        ("places", "Home Again", "Home"),
    ],
)
def test_the_same_file_offers_nothing_and_a_later_play_lands_on_the_kept(
    app: FastAPI, house: House, kind: str, source: str, into: str
) -> None:
    gone = house.ids[source]
    assert join(house, kind, source, into).status_code == 200
    shown = preview(house.client, data())
    assert shown["changed"] == []
    assert sum(count["new"] for count in shown["counts"].values()) == 0
    before = record(house, kind, into)["plays"]
    assert send(house.client, more()).status_code == 201
    assert record(house, kind, into)["plays"] == before + 1
    with app.state.database.read() as connection:
        texts = [
            row[0]
            for row in connection.execute(
                "SELECT data FROM changes WHERE entity_type = 'play' AND op = 'upsert'"
                " ORDER BY seq DESC LIMIT 1"
            )
        ]
    assert gone not in json.dumps(texts)
    sound(app)


def test_a_chain(app: FastAPI, house: House) -> None:
    for name in ("Once", "Twice"):
        made = house.client.post("/api/v1/places", json={"name": name})
        house.ids[name] = made.json()["id"]
    assert join(house, "places", "Home Again", "Once").status_code == 200
    assert join(house, "places", "Once", "Twice").status_code == 200
    assert preview(house.client, data())["changed"] == []
    assert send(house.client, more()).status_code == 201
    assert record(house, "places", "Twice")["plays"] == 2
    sound(app)


def test_refusals(app: FastAPI, house: House, account: Account) -> None:
    together = effect(house, "players", "Person 2", "Person 1")
    assert (together["same_play"], together["can_join"]) == (1, False)
    nameless = effect(house, "players", "Anonymous player", "Person 1")
    assert not nameless["can_join"]
    for source, code, status in (
        ("Person 2", "same_play", 409),
        ("Anonymous player", "nameless", 422),
    ):
        response = join(house, "players", source, "Person 1")
        assert (response.status_code, response.json()["detail"]["code"]) == (status, code)
    old = join(house, "players", "Person 3", "Person 1", version=9)
    assert old.json()["detail"]["code"] == "stale_version"
    assert join(house, "players", "Person 1", "Person 1").json()["detail"]["code"] == "same_record"
    assert (
        house.client.get("/api/v1/games/x/join", params={"into": house.ids["Kept"]}).status_code
        == 404
    )


def test_a_login_moves_and_two_logins_stay_apart(
    app: FastAPI, client: TestClient, house: House, account: Account
) -> None:
    second = client.post(
        "/api/v1/users",
        json={"username": "second", "display_name": "Second", "password": PASSPHRASE},
    ).json()
    three = house.ids["Person 3"]
    tied = client.patch(f"/api/v1/players/{three}", json={"version": 1, "user_id": account.user_id})
    assert tied.status_code == 200, tied.text
    assert join(house, "players", "Person 3", "Person 1").status_code == 200
    assert record(house, "players", "Person 1")["user_id"] == account.user_id
    two = house.ids["Person 2"]
    made = client.post("/api/v1/players", json={"name": "New", "user_id": second["id"]})
    house.ids["New"] = made.json()["id"]
    assert effect(house, "players", "New", "Person 1")["two_logins"]
    assert join(house, "players", "New", "Person 1").json()["detail"]["code"] == "two_logins"
    taken = client.patch(f"/api/v1/players/{two}", json={"version": 1, "user_id": second["id"]})
    assert taken.json()["detail"]["code"] == "login_taken"
    untied = client.patch(
        f"/api/v1/players/{made.json()['id']}", json={"version": 1, "user_id": None}
    )
    assert untied.json()["user_id"] is None


def test_add_and_rename(client: TestClient, app: FastAPI) -> None:
    claim(client, app)
    body = {"id": "22222222-2222-4222-8222-222222222222", "name": "  Table Game  "}
    made = client.post("/api/v1/games", json=body | {"cooperative": True, "is_expansion": True})
    assert made.status_code == 201, made.text
    game = made.json()
    assert (game["name"], game["cooperative"], game["is_base_game"]) == ("Table Game", True, False)
    again = client.post("/api/v1/games", json=body)
    assert (again.status_code, again.json()) == (200, game)
    # Two guests may share a name.
    for _ in range(2):
        assert client.post("/api/v1/players", json={"name": "Guest"}).status_code == 201
    for name in ("", "   ", "a" * 201):
        assert client.post("/api/v1/places", json={"name": name}).status_code == 422
    path = f"/api/v1/games/{game['id']}"
    renamed = client.patch(path, json={"version": 1, "name": "New Name", "highest_wins": False})
    assert (renamed.json()["version"], renamed.json()["highest_wins"]) == (2, False)
    assert client.patch(path, json={"version": 2}).json()["version"] == 2
    stale = client.patch(path, json={"version": 1, "name": "Mine"})
    assert stale.status_code == 409
    assert stale.json()["detail"]["current"]["name"] == "New Name"
    assert client.patch("/api/v1/games/x", json={"version": 1}).status_code == 404


def scored(house: House, **over: Any) -> Any:
    """A game as a phone sends it, with the ids it chose before any join."""
    body = {
        "game_id": house.ids["Copy"],
        "place_id": house.ids["Home Again"],
        "played_on": "2025-03-01",
        "players": [{"player_id": house.ids["Person 3"], "score_text": "5"}],
    } | over
    return house.client.post("/api/v1/plays", json=body)


def test_a_game_scored_while_its_records_were_joined_away_is_still_saved(house: House) -> None:
    assert join(house, "games", "Copy", "Kept").status_code == 200
    assert join(house, "places", "Home Again", "Home").status_code == 200
    response = scored(house)
    assert response.status_code == 201, response.text
    stored = response.json()["play"]
    assert (stored["game_id"], stored["place_id"]) == (house.ids["Kept"], house.ids["Home"])


def test_a_joined_person_is_followed_to_the_one_kept(house: House) -> None:
    added = house.client.post("/api/v1/players", json={"name": "Guest"}).json()
    again = house.client.post("/api/v1/players", json={"name": "Guest again"}).json()
    house.ids.update({"Guest": added["id"], "Guest again": again["id"]})
    assert join(house, "players", "Guest", "Guest again").status_code == 200
    assert join(house, "players", "Guest again", "Person 3").status_code == 200
    response = scored(house, players=[{"player_id": added["id"]}])
    assert response.status_code == 201, response.text
    assert response.json()["play"]["players"][0]["player_id"] == house.ids["Person 3"]


def test_two_people_joined_during_a_game_do_not_stop_it_being_saved(house: House) -> None:
    added = house.client.post("/api/v1/players", json={"name": "Guest"}).json()
    house.ids["Guest"] = added["id"]
    seats = [{"player_id": added["id"]}, {"player_id": house.ids["Person 3"]}]
    assert join(house, "players", "Guest", "Person 3").status_code == 200
    response = scored(house, players=seats)
    assert response.status_code == 201, response.text
    assert [seat["player_id"] for seat in response.json()["play"]["players"]] == [
        house.ids["Person 3"]
    ] * 2


def test_joined_expansions_become_one_and_never_the_game_itself(house: House) -> None:
    used = [house.ids["Extra"], house.ids["Extra Too"]]
    assert join(house, "games", "Extra Too", "Extra").status_code == 200
    response = scored(house, expansions=used)
    assert response.status_code == 201, response.text
    assert [item["game_id"] for item in response.json()["play"]["expansions"]] == [
        house.ids["Extra"]
    ]
    assert join(house, "games", "Extra", "Kept").status_code == 200
    response = scored(house, game_id=house.ids["Kept"], expansions=used[:1])
    assert response.status_code == 201, response.text
    assert response.json()["play"]["expansions"] == []
