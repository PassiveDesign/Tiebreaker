"""Everything as JSON and the plays as CSV."""

import csv
import io
import json
import shutil

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from tests import exports
from tests.conftest import Account, claim
from tests.household import House
from tiebreaker import export
from tiebreaker.config import Settings

EVERYTHING = "/api/v1/export/everything.json"
PLAYS = "/api/v1/export/plays.csv"


@pytest.fixture
def house(client: TestClient, account: Account) -> House:
    return House(client, exports.everything())


def binned_one(house: House) -> str:
    item = house.listed()[0]
    path = f"/api/v1/plays/{item['id']}?version={item['version']}"
    assert house.client.delete(path).status_code == 204
    return str(item["id"])


def test_no_table_and_no_column_is_forgotten(app: FastAPI) -> None:
    with app.state.database.read() as connection:
        tables = {
            row[0]
            for row in connection.execute(
                "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
            )
        }
        assert tables == set(export.TABLES) | export.LEFT_OUT_TABLES
        for table, (columns, _) in export.TABLES.items():
            held = {row["name"] for row in connection.execute(f"PRAGMA table_info({table})")}
            left = {name for owner, name in export.LEFT_OUT_COLUMNS if owner == table}
            assert held == set(columns) | left, table
    assert {("users", "password_hash")} == export.LEFT_OUT_COLUMNS


def test_everything(app: FastAPI, house: House, client: TestClient, settings: Settings) -> None:
    gone = binned_one(house)
    response = client.get(EVERYTHING)
    assert response.status_code == 200
    assert response.headers["content-disposition"] == (
        'attachment; filename="tiebreaker-2026-01-01.json"'
    )
    body = json.loads(response.text)
    assert (body["format"], body["version"]) == ("tiebreaker-export", 1)
    assert list(body["tables"]) == list(export.TABLES)
    with app.state.database.read() as connection:
        for table, (columns, order) in export.TABLES.items():
            rows = connection.execute(
                f"SELECT {', '.join(columns)} FROM {table} ORDER BY {order}"  # noqa: S608
            ).fetchall()
            written = body["tables"][table]
            assert len(written) == len(rows), table
            for found, row in zip(written, rows, strict=True):
                for name in columns:
                    if isinstance(found[name], dict | list):
                        assert found[name] == json.loads(row[name])
                    else:
                        assert found[name] == row[name]
        secrets = [
            row[0]
            for row in connection.execute(
                "SELECT password_hash FROM users UNION SELECT token_hash FROM sessions"
            )
        ]
    [binned] = [play for play in body["tables"]["plays"] if play["id"] == gone]
    assert binned["deleted_at"]
    assert body["tables"]["sheet_versions"][0]["layout"]["sections"]
    for secret in [*secrets, exports.EMAIL, "argon2"]:
        assert secret not in response.text
    assert not list(settings.config_dir.glob(".export-*"))


def row(
    play_id: str,
    day: str,
    game: str,
    person: str,
    score: str,
    total: str,
    winner: str,
    **over: str,
) -> list[str]:
    values = {
        "Play ID": play_id,
        "Date": day,
        "Game": game,
        "Place": "Place One",
        "Minutes": "45",
        "Ignored": "no",
        "Online": "no",
        "Person": person,
        "Score": score,
        "Total": total,
        "Winner": winner,
        "Start player": "no",
        "New to game": "no",
        "Entered": f"{day} 20:00:00",
    } | over
    return [values.get(name, "") for name in export.CSV_COLUMNS]


def table(client: TestClient) -> list[list[str]]:
    response = client.get(PLAYS)
    assert response.status_code == 200
    assert response.content.startswith(b"\xef\xbb\xbf")
    assert response.text.endswith('"\r\n')
    return list(csv.reader(io.StringIO(response.content.decode("utf-8-sig"))))


def test_rows_worked_out_by_hand(app: FastAPI, house: House, client: TestClient) -> None:
    header, *rows = table(client)
    assert header == list(export.CSV_COLUMNS)
    with app.state.database.read() as connection:
        ids = {
            int(row[0][-3:]): row[1]
            for row in connection.execute(
                "SELECT source_uuid, entity_id FROM import_links WHERE kind = 'play'"
            )
        }

    def of(number: int) -> list[list[str]]:
        return [found for found in rows if found[0] == ids[number]]

    one, day = "Example Game 1", "2020-01-01"
    assert of(1) == [
        row(ids[1], day, one, "Player One", "23+24-8", "39", "yes",
            **{"BoardGameGeek play ID": "1001"}),
        row(ids[1], day, one, "Player Two", "20", "20", "no",
            **{"BoardGameGeek play ID": "1001"}),
    ]  # fmt: skip
    assert of(3) == [
        row(ids[3], "2020-01-03", one, "Player One", "", "", "yes",
            **{"BoardGameGeek play ID": "1003"}),
        row(ids[3], "2020-01-03", one, "Player Two", "", "", "no",
            **{"BoardGameGeek play ID": "1003"}),
    ]  # fmt: skip
    teams = (ids[8], "2020-01-08", "Example Game 4")
    more = {"BoardGameGeek play ID": "1008"}
    assert of(8) == [
        row(*teams, "Player One", "30", "30", "yes", Team="Red", Role="Scout", **more),
        row(*teams, "Player Two", "20", "20", "no", Team="Blue", **more),
        row(*teams, "Player Three", "", "", "yes", Team="Red", **more),
        row(*teams, "Player Four", "", "", "no", Team="Blue", **more),
    ]
    nameless = (ids[9], "2020-01-09", one)
    more = {"BoardGameGeek play ID": "1009"}
    assert of(9) == [
        row(*nameless, "Player One", "9", "9", "yes", **more),
        row(*nameless, "Visitor A", "7", "7", "no", **more),
        row(*nameless, "Visitor B", "6", "6", "no", **more),
    ]
    used = {"Expansions": "Example Expansion"}
    assert of(119) == [
        row(ids[119], "2020-01-19", one, "Player One", "14", "14", "yes", **used),
        row(ids[119], "2020-01-19", one, "Player Two", "13", "13", "no", **used),
    ]
    assert [found[1] for found in rows] == sorted((found[1] for found in rows), reverse=True)


def test_the_bin_and_formulas(house: House, client: TestClient) -> None:
    gone = binned_one(house)
    player = house.ids["Player One"]
    assert (
        client.patch(f"/api/v1/players/{player}", json={"version": 1, "name": "=1+1"}).status_code
        == 200
    )
    body = {
        "game_id": house.ids["Example Game 1"],
        "played_on": "2026-01-01",
        "players": [{"player_id": player, "score_text": "-3"}],
    }
    assert client.post("/api/v1/plays", json=body).status_code == 201
    _, first, *rest = table(client)
    names = dict(zip(export.CSV_COLUMNS, first, strict=True))
    assert (names["Person"], names["Score"], names["Total"]) == ("'=1+1", "-3", "-3")
    assert gone not in [found[0] for found in rest]


def test_two_at_once_and_no_more(
    app: FastAPI, client: TestClient, account: Account, settings: Settings
) -> None:
    now = app.state.clock.now()
    held = [export.Export(settings.config_dir, app.state.exports, now) for _ in range(2)]
    for path in (EVERYTHING, PLAYS):
        response = client.get(path)
        assert (response.status_code, response.json()["detail"]["code"]) == (409, "export_busy")
    # One that is broken off half-way, and one that finishes.
    broken = export.everything(held[0])
    next(broken)
    broken.close()
    list(export.plays_csv(held[1]))
    assert not list(settings.config_dir.glob(".export-*"))
    assert app.state.exports.taken == 0
    assert client.get(EVERYTHING).status_code == 200


def test_no_room(
    app: FastAPI, client: TestClient, account: Account, monkeypatch: pytest.MonkeyPatch
) -> None:
    real = shutil.disk_usage
    monkeypatch.setattr(shutil, "disk_usage", lambda path: real(path)._replace(free=10))
    response = client.get(PLAYS)
    assert (response.status_code, response.json()["detail"]["code"]) == (507, "no_room")
    assert app.state.exports.taken == 0


def test_a_session_is_needed(app: FastAPI, client: TestClient) -> None:
    claim(client, app)
    client.cookies.clear()
    for path in (EVERYTHING, PLAYS):
        assert client.get(path).status_code == 401
