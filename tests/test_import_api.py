"""The import, the history and a new play over HTTP."""

import logging
from pathlib import Path
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from tests import exports
from tests.conftest import PASSPHRASE, Account, claim, make_client
from tests.exports import uid
from tiebreaker import __version__

IMPORTS = "/api/v1/imports"
PREVIEW = f"{IMPORTS}/preview"
# Everything in an export of this module that a log or a failure must not repeat.
PRIVATE = ("Player One", "Example Game", "Place One", exports.EMAIL, "aaaaaaaa-", "bbbbbbbb-")


def preview(client: TestClient, data: exports.Json) -> dict[str, Any]:
    response = client.post(PREVIEW, json={"text": exports.text_of(data)})
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


def send(client: TestClient, data: exports.Json, **more: Any) -> Any:
    digest = preview(client, data)["digest"]
    return client.post(IMPORTS, json={"text": exports.text_of(data), "digest": digest, **more})


def overview(client: TestClient) -> dict[str, Any]:
    body: dict[str, Any] = client.get("/api/v1/overview").json()
    return body


def test_preview_then_import(client: TestClient, account: Account) -> None:
    data = exports.everything()
    shown = preview(client, data)
    assert shown["app_version"] == "v6.21.1 (6210101)"
    assert shown["counts"]["play"]["new"] == len(data["plays"])
    assert shown["players"][0] == {
        "uuid": uid("player", 1),
        "name": "Player One",
        "is_anonymous": False,
        "plays": len(data["plays"]),
        "is_exporter": True,
        "user_id": None,
    }
    assert len(shown["likely_duplicates"]) == 1
    assert [item["duration_minutes"] for item in shown["long_durations"]] == [18_000]
    assert len(shown["unknown_players"]) == 2
    assert len(shown["without_winner"]) == len(shown["ignored"]) == 1
    assert {odd["code"] for odd in shown["odd"]} >= {"own_expansion", "unmatched_cells"}
    assert shown["left_out"] == {"tags": 1, "groups": 1, "challenges": 1}
    assert shown["deleted_objects"]["Play"] == {"total": 1, "here": 0}
    assert shown["changed"] == []
    assert overview(client)["plays"] == 0

    done = send(client, data, logins={account.user_id: uid("player", 1)})
    assert done.status_code == 201, done.text
    assert done.json()["added"]["play"] == len(data["plays"])
    assert overview(client) == {
        "plays": len(data["plays"]),
        "games": 6,
        "players": 5,
        "places": 2,
        "last_played_on": "2020-01-20",
        "version": __version__,
    }
    [listed] = client.get(IMPORTS).json()
    assert (listed["id"], listed["user_id"]) == (done.json()["import_id"], account.user_id)
    assert listed["counts"]["added"]["game"] == 6

    again = preview(client, data)
    assert again["players"][0]["user_id"] == account.user_id
    assert again["counts"]["play"]["new"] == 0
    assert again["deleted_objects"]["Play"] == {"total": 1, "here": 1}
    repeated = send(client, data)
    assert (repeated.status_code, repeated.json()["import_id"]) == (200, None)
    assert len(client.get(IMPORTS).json()) == 1


def test_a_later_file_and_an_approved_change(client: TestClient, account: Account) -> None:
    send(client, exports.everything())
    shown = preview(client, exports.later())
    [change] = shown["changed"]
    assert (change["kind"], change["uuid"]) == ("play", uid("play", 1))
    done = send(client, exports.later(), changes=[{"kind": "play", "uuid": change["uuid"]}])
    assert done.json()["added"] == {"game": 0, "player": 1, "place": 0, "play": 1}
    assert done.json()["changed"]["play"] == 1


def test_a_file_over_a_mebibyte(client: TestClient, account: Account) -> None:
    data = exports.large()
    assert len(exports.text_of(data).encode()) > 1024 * 1024
    done = send(client, data)
    assert done.status_code == 201, done.text
    assert done.json()["added"]["play"] == overview(client)["plays"] == len(data["plays"])


@pytest.mark.parametrize(
    ("more", "code"),
    [
        ({"logins": {"nobody": uid("player", 1)}}, "bad_login"),
        ({"logins": {"ME": uid("player", exports.NAMELESS)}}, "bad_login"),
        ({"logins": {"ME": uid("player", 99)}}, "bad_login"),
        ({"changes": [{"kind": "play", "uuid": uid("play", 1)}]}, "bad_selection"),
    ],
)
def test_refusals(client: TestClient, account: Account, more: dict[str, Any], code: str) -> None:
    if "ME" in more.get("logins", {}):
        more = {"logins": {account.user_id: more["logins"]["ME"]}}
    response = send(client, exports.everything(), **more)
    assert response.status_code == 422
    assert response.json()["detail"]["code"] == code
    assert overview(client)["plays"] == 0


def test_something_changed_between_preview_and_import(
    client: TestClient, app: FastAPI, account: Account
) -> None:
    send(client, exports.everything())
    later = exports.later()
    digest = preview(client, later)["digest"]
    with app.state.database.write() as connection:
        connection.execute("UPDATE plays SET version = version + 1")
    body = {"text": exports.text_of(later), "digest": digest}
    response = client.post(IMPORTS, json=body)
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "preview_changed"
    assert overview(client)["plays"] == len(exports.everything()["plays"])
    # Another file than the one shown is refused the same way.
    other = {"text": exports.text_of(exports.everything()), "digest": digest}
    assert client.post(IMPORTS, json=other).status_code == 409


def test_another_kind_of_file(client: TestClient, account: Account) -> None:
    for path, extra in ((PREVIEW, {}), (IMPORTS, {"digest": "x"})):
        response = client.post(path, json={"text": "Player One"} | extra)
        assert response.status_code == 422
        assert response.json()["detail"]["code"] == "not_bgstats"
        assert "Player One" not in response.text


def test_a_body_of_the_wrong_shape_is_not_repeated(client: TestClient, account: Account) -> None:
    text = exports.text_of(exports.everything())
    for path, body in (
        (IMPORTS, {"text": text}),
        (PREVIEW, {"text": text, "Player One": 1}),
        (PREVIEW, {"text": [text]}),
    ):
        response = client.post(path, json=body)
        assert response.status_code == 422
        assert exports.EMAIL not in response.text


_NEW_PLAY = {"game_id": "x", "played_on": "2020-01-01", "players": [{"player_id": "x"}]}


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("post", PREVIEW, {"text": "{}"}),
        ("post", IMPORTS, {"text": "{}", "digest": "x"}),
        ("get", IMPORTS, None),
        ("get", "/api/v1/plays", None),
        ("post", "/api/v1/plays", _NEW_PLAY),
        ("get", "/api/v1/overview", None),
    ],
)
def test_a_session_is_needed(
    client: TestClient, method: str, path: str, body: dict[str, Any] | None
) -> None:
    response = client.request(method, path, json=body)
    assert response.status_code == 401


def test_the_log_holds_counts_only(
    app: FastAPI, tmp_path: Path, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    caplog.set_level(logging.DEBUG)
    client = make_client(app)
    claim(client, app)
    assert send(client, exports.everything()).status_code == 201

    def broken(*_: object, **__: object) -> None:
        raise RuntimeError(f"Player One {exports.EMAIL} {uid('play', 1)}")

    monkeypatch.setattr("tiebreaker.store.add_play", broken)
    failed = send(client, exports.later())
    assert failed.status_code == 500
    assert failed.json()["detail"]["code"] == "import_failed"
    assert "Import " in caplog.text and "The import failed: RuntimeError" in caplog.text
    for private in (*PRIVATE, PASSPHRASE):
        assert private not in caplog.text
        assert private not in failed.text


def test_a_tag_reference_of_the_wrong_kind_is_read(client: TestClient, account: Account) -> None:
    data = exports.everything()
    data["plays"][0]["tags"] = [{"tagRefId": {}}]
    assert {"bad_value"} <= {odd["code"] for odd in preview(client, data)["odd"]}
    assert send(client, data).status_code == 201


@pytest.mark.parametrize(
    ("name", "paths"), [("plan", ("preview",)), ("read", ("preview", "import"))]
)
def test_a_failure_names_nothing(
    client: TestClient,
    account: Account,
    caplog: pytest.LogCaptureFixture,
    monkeypatch: pytest.MonkeyPatch,
    name: str,
    paths: tuple[str, ...],
) -> None:
    def broken(*_: object, **__: object) -> None:
        raise TypeError(f"Player One {exports.EMAIL}")

    monkeypatch.setattr(f"tiebreaker.api.imports.{name}", broken)
    text = exports.text_of(exports.everything())
    for path in paths:
        url, body = (PREVIEW, {}) if path == "preview" else (IMPORTS, {"digest": "x"})
        response = client.post(url, json={"text": text} | body)
        assert response.status_code == 500
        assert response.json()["detail"] == {
            "code": f"{path}_failed",
            "message": f"The {path} failed. Nothing was changed",
        }
        assert f"The {path} failed: TypeError" in caplog.text
        for private in PRIVATE:
            assert private not in response.text
            assert private not in caplog.text


def test_changes_are_shown_in_words(client: TestClient, account: Account) -> None:
    send(client, exports.everything())
    later = exports.later()
    changed = later["plays"][0]
    # Moved to a game that is new in the file, with another score and place.
    later["games"].append(exports.game(900, "Brand New Game"))
    changed["gameRefId"] = 900
    changed["locationRefId"] = 502
    changed["playerScores"][0]["score"] = "1+2"
    shown = preview(client, later)
    [change] = shown["changed"]
    assert change["label"] == "Brand New Game, 2020-01-01"
    words = {item["field"]: (item["old"], item["new"]) for item in change["shown"]}
    assert words["Game"] == ("Example Game 1", "Brand New Game")
    assert words["Place"] == ("Place One", "Place Two")
    assert words["People"][0].startswith("Player One 39, won; Player Two 20")
    assert words["People"][1].startswith("Player One 3, won")
    assert words["Notes"] == ("nothing", "A comment added later")
    fields = change["fields"]
    ids = [fields["game_id"]["old"], fields["game_id"]["new"], fields["place_id"]["new"]]
    ids += [seat["player_id"] for seat in fields["players"]["new"]]
    text = str(change["shown"])
    assert not [entity_id for entity_id in ids if entity_id in text]
    assert all(odd["label"] for odd in shown["odd"])
