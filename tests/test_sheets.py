"""Score sheets on the server: built, changed and copied, with every version kept (HP9)."""

import json
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from tests import exports
from tests.conftest import Account
from tests.household import House
from tests.sheet_layouts import layout, line, part
from tests.test_import_api import send
from tiebreaker.bgstats.sheets import read_sheet
from tiebreaker.layout import Layout, canonical

ID = "11111111-1111-4111-8111-111111111111"


@pytest.fixture
def house(client: TestClient, account: Account) -> House:
    return House(client, exports.full_sheet())


def make(house: House, **over: Any) -> Any:
    body = {"game_id": house.ids["Sheet Game"], "name": "Built", "layout": layout()} | over
    return house.client.post("/api/v1/sheets", json=body)


def listed(house: House, game: str = "Sheet Game") -> list[dict[str, Any]]:
    response = house.client.get("/api/v1/sheets", params={"game_id": house.ids[game]})
    assert response.status_code == 200, response.text
    found: list[dict[str, Any]] = response.json()["sheets"]
    return found


def change(house: House, sheet: dict[str, Any], **sent: Any) -> Any:
    body = {"version": sheet["version"]} | sent
    return house.client.patch(f"/api/v1/sheets/{sheet['id']}", json=body)


def feed(client: TestClient) -> list[dict[str, Any]]:
    changes: list[dict[str, Any]] = client.get("/api/v1/sync", params={"limit": 500}).json()[
        "changes"
    ]
    return changes


def version_rows(app: FastAPI) -> list[tuple[Any, ...]]:
    with app.state.database.read() as connection:
        rows = connection.execute("SELECT * FROM sheet_versions ORDER BY sheet_id, number")
        return [tuple(row) for row in rows.fetchall()]


def test_add_list_and_read(house: House) -> None:
    [imported] = listed(house)
    assert imported["is_usual"]
    made = make(house, id=ID)
    assert made.status_code == 201, made.text
    sheet = made.json()["sheet"]
    assert (sheet["id"], sheet["name"], sheet["is_usual"]) == (ID, "Built", False)
    assert [item["id"] for item in listed(house)] == [imported["id"], ID]
    again = make(house, id=ID, name="Other")
    assert (again.status_code, again.json()["sheet"]["name"]) == (200, "Built")
    assert house.client.get(f"/api/v1/sheets/{ID}").json()["sheet"] == sheet
    assert house.client.get("/api/v1/sheets/nothing").status_code == 404


def test_the_first_sheet_of_a_game_is_the_usual_one(house: House) -> None:
    made = make(house, game_id=house.ids["Sheet Expansion"]).json()["sheet"]
    assert made["is_usual"]


def test_the_usual_mark_moves_with_both_sheets_in_the_feed(house: House) -> None:
    [imported] = listed(house)
    built = make(house).json()["sheet"]
    before = len(feed(house.client))
    response = change(house, built, is_usual=True)
    assert response.status_code == 200 and response.json()["sheet"]["is_usual"]
    new = feed(house.client)[before:]
    assert [(item["id"], item["data"]["is_usual"]) for item in new] == [
        (imported["id"], False),
        (built["id"], True),
    ]


def test_an_imported_layout_saved_unchanged_has_its_old_text(app: FastAPI, house: House) -> None:
    for data in (exports.full_sheet(), exports.everything()):
        for play in data["plays"]:
            found = read_sheet(play.get("scoresheet"))
            if found is not None:
                parsed = Layout.model_validate_json(found.layout_text)
                assert canonical(parsed) == (found.layout_text, found.layout_hash)
    [imported] = listed(house)
    rows = version_rows(app)
    response = change(house, imported, layout=imported["versions"][0]["layout"])
    assert response.status_code == 200
    assert response.json()["sheet"] == imported
    assert version_rows(app) == rows


def test_a_play_keeps_the_sheet_it_was_played_with(app: FastAPI, house: House) -> None:
    """Hard problem 9."""
    [imported] = listed(house)
    old = imported["versions"][0]
    play_id = house.listed()[0]["id"]
    rows = version_rows(app)
    edited = json.loads(json.dumps(old["layout"]))
    edited["sections"][0]["rows"][0]["label"] = "Renamed"
    sheet = change(house, imported, layout=edited).json()["sheet"]
    assert [item["number"] for item in sheet["versions"]] == [1, 2]
    assert sheet["version"] == imported["version"] + 1
    assert sheet["versions"][0] == old
    assert house.play(play_id)["sheet_version_id"] == old["id"]
    assert version_rows(app)[0] == rows[0]


def test_an_import_does_not_take_the_mark_from_a_sheet_built_here(
    client: TestClient, account: Account
) -> None:
    house = House(
        client,
        exports.export(
            games=[exports.game(71, "Sheet Game")], players=[exports.player(1, "Player One")]
        ),
    )
    built = make(house).json()["sheet"]
    assert send(client, exports.full_sheet()).status_code == 201
    usual = [item["id"] for item in listed(house) if item["is_usual"]]
    assert usual == [built["id"]]
    assert len(listed(house)) == 2


def test_a_later_play_on_an_old_layout_uses_that_version(
    client: TestClient, account: Account
) -> None:
    first = exports.full_sheet()
    later = exports.full_sheet()
    first["plays"] = first["plays"][:1]
    house = House(client, first)
    [imported] = listed(house)
    changed = layout()
    assert change(house, imported, layout=changed).status_code == 200
    assert send(client, later).status_code == 201
    [after] = listed(house)
    versions = {house.play(item["id"])["sheet_version_id"] for item in house.listed()}
    assert versions == {imported["versions"][0]["id"]}
    assert len(after["versions"]) == 2


def test_stale_and_nothing_different(app: FastAPI, house: House) -> None:
    built = make(house).json()["sheet"]
    rows, changes = version_rows(app), len(feed(house.client))
    for sent in ({}, {"name": "Built"}, {"layout": layout()}):
        response = change(house, built, **sent)
        assert (response.status_code, response.json()["sheet"]) == (200, built)
    assert (version_rows(app), len(feed(house.client))) == (rows, changes)
    assert change(house, built, name="New").status_code == 200
    stale = change(house, built, name="Newer")
    detail = stale.json()["detail"]
    assert (stale.status_code, detail["code"]) == (409, "stale_version")
    assert detail["current"]["name"] == "New"


@pytest.mark.parametrize(
    "sheet,code",
    [
        (layout(part([])), "empty_sheet"),
        (layout(*[part([line(f"{n}")]) for n in range(101)]), None),
        (layout(part([line("L")] * 200), part([line("L")] * 101)), "too_large_sheet"),
        (layout(part([line("L" * 500, labels={"de": "L" * 500})] * 250)), "too_large_sheet"),
        (layout(part([line("L" * 501)])), None),
        (layout(part([line("L", color="a" * 51)])), None),
        (layout(part([line("L", value="1" * 51)])), None),
        (layout(part([line("L", other=1)])), None),
        (layout(part([line("L", negative="yes")])), None),
        (layout(format=2), None),
    ],
    ids=["empty", "sections", "rows", "text", "label", "colour", "value", "key", "type", "format"],
)
def test_limits(house: House, sheet: dict[str, Any], code: str | None) -> None:
    response = make(house, layout=sheet)
    assert response.status_code == 422, response.text
    if code:
        assert response.json()["detail"]["code"] == code


def test_a_joined_game_is_followed_and_renamed_in_conditions(
    client: TestClient, account: Account
) -> None:
    house = House(client, exports.full_sheet())
    for name in ("Gone", "Kept"):
        made = client.post("/api/v1/games", json={"name": name}).json()
        house.ids[name] = made["id"]
    only = layout(part([line("L", show_with_games=[house.ids["Gone"]])]))
    built = make(house, layout=only).json()["sheet"]
    body = {"into": house.ids["Kept"], "version": 1, "into_version": 1}
    assert client.post(f"/api/v1/games/{house.ids['Gone']}/join", json=body).status_code == 200
    after = client.get(f"/api/v1/sheets/{built['id']}").json()["sheet"]
    assert after["versions"][0] == built["versions"][0]
    lines = after["versions"][1]["layout"]["sections"][0]["rows"]
    assert lines[0]["show_with_games"] == [house.ids["Kept"]]
    followed = make(house, game_id=house.ids["Gone"]).json()["sheet"]
    assert followed["game_id"] == house.ids["Kept"]
