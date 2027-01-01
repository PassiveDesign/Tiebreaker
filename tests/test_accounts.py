import logging
import threading
from typing import Any

import argon2
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from tests.conftest import (
    PASSPHRASE,
    Account,
    FakeClock,
    cheap_hasher,
    claim,
    make_client,
    setup_code,
)
from tiebreaker.app import create_app
from tiebreaker.config import Settings
from tiebreaker.security.sessions import COOKIE, token_hash

SECOND = {"username": "second", "display_name": "Second", "password": PASSPHRASE}


def sign_in(client: TestClient, username: str = "first", password: str = PASSPHRASE) -> Any:
    return client.post("/api/v1/session", json={"username": username, "password": password})


def test_setup_works_once(client: TestClient, app: FastAPI) -> None:
    assert client.get("/api/v1/setup").json() == {"needed": True}
    code = setup_code(app)
    account = claim(client, app)
    assert client.get("/api/v1/setup").json() == {"needed": False}
    session = client.get("/api/v1/session").json()
    assert session["user"]["id"] == account.user_id
    assert session["user"]["is_admin"] is True
    assert session["csrf_token"] == account.csrf
    again = client.post("/api/v1/setup", json={**SECOND, "code": code})
    assert again.status_code == 409
    assert again.json()["detail"]["code"] == "setup_done"


def test_wrong_code_is_refused(client: TestClient) -> None:
    response = client.post("/api/v1/setup", json={**SECOND, "code": "0" * 16})
    assert response.status_code == 403
    assert response.json()["detail"]["code"] == "bad_setup_code"
    assert client.get("/api/v1/setup").json() == {"needed": True}


@pytest.mark.parametrize("length", [14, 129])
def test_password_length(client: TestClient, app: FastAPI, length: int) -> None:
    body = {**SECOND, "code": setup_code(app), "password": "x" * length}
    assert client.post("/api/v1/setup", json=body).status_code == 422


def test_two_simultaneous_claims(settings: Settings, clock: FakeClock) -> None:
    barrier = threading.Barrier(2, timeout=10)
    waiting = threading.Event()

    class Together(argon2.PasswordHasher):
        def hash(self, password: str | bytes, *, salt: bytes | None = None) -> str:
            if waiting.is_set():
                barrier.wait()
            return super().hash(password, salt=salt)

    app = create_app(
        settings, clock=clock, hasher=Together(time_cost=1, memory_cost=8, parallelism=1)
    )
    code = setup_code(app)
    waiting.set()
    statuses: list[int] = []

    def attempt(username: str) -> None:
        body = {**SECOND, "username": username, "code": code}
        statuses.append(make_client(app).post("/api/v1/setup", json=body).status_code)

    threads = [threading.Thread(target=attempt, args=(name,)) for name in ("one", "two")]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert sorted(statuses) == [201, 409]


def test_setup_code_is_logged_only_when_needed(
    settings: Settings, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.INFO, logger="tiebreaker")
    app = create_app(settings, hasher=cheap_hasher())
    code = setup_code(app)
    assert caplog.messages.count(f"Tiebreaker setup code: {code}") == 1
    claim(make_client(app), app)
    caplog.clear()
    restarted = create_app(settings, hasher=cheap_hasher())
    assert not any("setup code" in message for message in caplog.messages)
    body = {**SECOND, "code": code}
    assert make_client(restarted).post("/api/v1/setup", json=body).status_code == 409


def test_second_user_and_admin_only(client: TestClient, account: Account) -> None:
    added = client.post("/api/v1/users", json=SECOND)
    assert added.status_code == 201
    assert added.json()["is_admin"] is False
    taken = client.post("/api/v1/users", json={**SECOND, "username": "SECOND"})
    assert taken.status_code == 409
    assert taken.json()["detail"]["code"] == "username_taken"
    assert [user["username"] for user in client.get("/api/v1/users").json()] == [
        "first",
        "second",
    ]
    assert sign_in(client, "second").status_code == 200
    csrf = client.get("/api/v1/session").json()["csrf_token"]
    refused = client.post(
        "/api/v1/users",
        json={**SECOND, "username": "third"},
        headers={"X-Tiebreaker-CSRF": csrf},
    )
    assert refused.status_code == 403
    assert refused.json()["detail"]["code"] == "admin_only"


def test_failures_look_the_same(client: TestClient, account: Account) -> None:
    wrong_user = sign_in(client, "nobody")
    wrong_password = sign_in(client, password="wrong guess")  # noqa: S106
    assert wrong_user.status_code == wrong_password.status_code == 401
    assert wrong_user.content == wrong_password.content


@pytest.mark.parametrize(("scheme", "secure"), [("http", False), ("https", True)])
def test_cookie_flags(app: FastAPI, scheme: str, secure: bool) -> None:
    client = make_client(app, base_url=f"{scheme}://testserver")
    claim(client, app)
    header = sign_in(client).headers["set-cookie"].lower()
    assert header.startswith(f"{COOKIE}=")
    assert "httponly" in header
    assert "samesite=lax" in header
    assert "path=/" in header
    assert f"max-age={180 * 24 * 3600}" in header
    assert "domain=" not in header
    assert ("secure" in header) is secure


def test_idle_expiry(client: TestClient, account: Account, clock: FakeClock) -> None:
    clock.advance(days=29)
    assert client.get("/api/v1/session").status_code == 200
    clock.advance(days=29)
    assert client.get("/api/v1/session").status_code == 200
    clock.advance(days=30)
    response = client.get("/api/v1/session")
    assert response.status_code == 401
    assert response.json()["detail"]["code"] == "not_signed_in"


def test_absolute_expiry(client: TestClient, account: Account, clock: FakeClock) -> None:
    for _ in range(8):
        clock.advance(days=20)
        assert client.get("/api/v1/session").status_code == 200
    clock.advance(days=20)
    assert client.get("/api/v1/session").status_code == 401


def test_sign_out_ends_the_session(client: TestClient, account: Account) -> None:
    token = client.cookies[COOKIE]
    assert client.delete("/api/v1/session").status_code == 204
    assert client.get("/api/v1/session").status_code == 401
    client.cookies.set(COOKIE, token)
    assert client.get("/api/v1/session").status_code == 401


def test_password_is_rehashed_after_sign_in(settings: Settings) -> None:
    app = create_app(settings, hasher=cheap_hasher())
    claim(make_client(app), app)
    stronger = argon2.PasswordHasher(time_cost=2, memory_cost=8, parallelism=1)
    client = make_client(create_app(settings, hasher=stronger))
    assert sign_in(client).status_code == 200
    with app.state.database.read() as connection:
        stored = connection.execute("SELECT password_hash FROM users").fetchone()[0]
    assert not stronger.check_needs_rehash(stored)


def test_no_secret_in_feed_or_history(client: TestClient, app: FastAPI, account: Account) -> None:
    client.post("/api/v1/users", json=SECOND)
    token = client.cookies[COOKIE]
    with app.state.database.read() as connection:
        rows = [tuple(row) for row in connection.execute("SELECT * FROM changes")]
        rows += [tuple(row) for row in connection.execute("SELECT * FROM history")]
        stored = [row[0] for row in connection.execute("SELECT token_hash FROM sessions")]
    text = repr(rows)
    assert len(rows) == 4
    assert token_hash(token) in stored and token not in stored
    for secret in (token, token_hash(token), "$argon2", PASSPHRASE, "password"):
        assert secret not in text


def test_production_hasher_is_argon2id() -> None:
    from tiebreaker.security.passwords import Passwords

    assert Passwords().hash(PASSPHRASE).startswith("$argon2id$")
