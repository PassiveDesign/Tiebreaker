import json
import re
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from tests.conftest import PASSPHRASE, claim, make_client
from tiebreaker.security.csrf import HEADER
from tiebreaker.security.sessions import COOKIE, csrf_token

OWN = "http://tiebreaker.example.test"
NO_SESSION = {("post", "/api/v1/session"), ("post", "/api/v1/setup")}


def mutating_operations(app: FastAPI) -> list[tuple[str, str]]:
    return [
        (method, path)
        for path, operations in app.openapi()["paths"].items()
        for method in operations
        if method not in ("get", "head", "options")
    ]


def row_counts(app: FastAPI) -> list[int]:
    with app.state.database.read() as connection:
        return [
            connection.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]  # noqa: S608
            for table in (
                "changes",
                "history",
                "sessions",
                "imports",
                "plays",
                "games",
                "players",
                "places",
                "sheets",
                "sheet_versions",
                "duplicates",
            )
        ]


def signed_in(app: FastAPI, raw_client: TestClient) -> tuple[str, str]:
    """Give the attacker's client a live session cookie; return it and its token."""
    victim = make_client(app)
    claim(victim, app)
    session = victim.cookies[COOKIE]
    raw_client.cookies.set(COOKIE, session)
    return session, csrf_token(session)


def test_every_change_from_elsewhere_is_blocked(app: FastAPI, raw_client: TestClient) -> None:
    session, token = signed_in(app, raw_client)
    other = make_client(app)
    other.post("/api/v1/session", json={"username": "first", "password": PASSPHRASE})
    other_token = csrf_token(other.cookies[COOKIE])
    assert other.cookies[COOKIE] != session
    operations = mutating_operations(app)
    assert ("post", "/api/v1/users") in operations
    assert ("delete", "/api/v1/session") in operations
    for new in (
        ("post", "/api/v1/games"),
        ("patch", "/api/v1/players/{entity_id}"),
        ("post", "/api/v1/places/{entity_id}/join"),
        ("put", "/api/v1/plays/{play_id}"),
        ("delete", "/api/v1/plays/{play_id}"),
        ("post", "/api/v1/bin/{play_id}/restore"),
        ("post", "/api/v1/backups"),
        ("post", "/api/v1/sheets"),
        ("patch", "/api/v1/sheets/{sheet_id}"),
        ("post", "/api/v1/duplicates/{flag_id}"),
        ("post", "/api/v1/sync/additions"),
    ):
        assert new in operations
    before = row_counts(app)
    attacks: list[dict[str, str]] = [
        {HEADER: token, "Origin": "https://evil.example.test"},
        {HEADER: token, "Origin": "http://sibling.example.test"},
        {HEADER: token, "Origin": "null"},
        {HEADER: token, "Sec-Fetch-Site": "cross-site"},
        {HEADER: token, "Sec-Fetch-Site": "same-site"},
        {"Origin": OWN},
        {"Origin": OWN, HEADER: other_token},
    ]
    body = {
        "username": "intruder",
        "display_name": "Intruder",
        "password": PASSPHRASE,
    }
    for method, template in operations:
        path = re.sub(r"\{[^}]+\}", "x", template) + "?version=1"
        for headers in attacks:
            if headers.get(HEADER) == other_token and (method, template) in NO_SESSION:
                continue
            response = raw_client.request(
                method,
                path,
                content=json.dumps(body),
                headers={"Content-Type": "application/json", **headers},
            )
            case = (method, template, headers)
            assert response.status_code == 403, case
            assert response.json()["detail"]["code"] == "cross_site_blocked", case
            assert "access-control-allow-origin" not in response.headers, case
    assert row_counts(app) == before


@pytest.mark.parametrize("path", ["/api/v1/users", "/api/v1/session"])
def test_form_style_body_is_refused(app: FastAPI, raw_client: TestClient, path: str) -> None:
    _, token = signed_in(app, raw_client)
    before = row_counts(app)
    body = {"username": "first", "password": PASSPHRASE}
    if path.endswith("users"):
        body |= {"username": "intruder", "display_name": "Intruder"}
    response = raw_client.post(
        path, content=json.dumps(body), headers={"Content-Type": "text/plain", HEADER: token}
    )
    assert response.status_code == 422
    assert row_counts(app) == before


@pytest.mark.parametrize(
    "headers",
    [
        {},
        {"Origin": OWN},
        {"Origin": f"{OWN}:80"},
        {"Origin": "https://tiebreaker.example.test"},
        {"Origin": OWN, "Sec-Fetch-Site": "same-origin"},
        {"Sec-Fetch-Site": "none"},
    ],
)
def test_own_requests_succeed(
    app: FastAPI, raw_client: TestClient, headers: dict[str, str]
) -> None:
    _, token = signed_in(app, raw_client)
    response: Any = raw_client.post(
        "/api/v1/users",
        json={"username": "second", "display_name": "Second", "password": PASSPHRASE},
        headers={HEADER: token, **headers},
    )
    assert response.status_code == 201, response.text
    assert "access-control-allow-origin" not in response.headers


def test_another_port_is_another_origin(app: FastAPI, raw_client: TestClient) -> None:
    _, token = signed_in(app, raw_client)
    response = raw_client.delete(
        "/api/v1/session", headers={HEADER: token, "Origin": f"{OWN}:8080"}
    )
    assert response.status_code == 403


def test_sign_in_needs_the_header_but_no_token(app: FastAPI, raw_client: TestClient) -> None:
    signed_in(app, raw_client)
    body = {"username": "first", "password": PASSPHRASE}
    assert raw_client.post("/api/v1/session", json=body).status_code == 403
    assert raw_client.post("/api/v1/session", json=body, headers={HEADER: ""}).status_code == 403
    accepted = raw_client.post("/api/v1/session", json=body, headers={HEADER: "1"})
    assert accepted.status_code == 200


def test_preflight_is_given_no_permission(client: TestClient) -> None:
    response = client.options(
        "/api/v1/session",
        headers={"Origin": "https://evil.example.test", "Access-Control-Request-Method": "POST"},
    )
    assert "access-control-allow-origin" not in response.headers
