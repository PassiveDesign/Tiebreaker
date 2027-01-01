import re
import socket
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from http.cookies import SimpleCookie
from pathlib import Path

import argon2
import httpx2
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from tiebreaker.app import create_app
from tiebreaker.config import Settings
from tiebreaker.security.csrf import HEADER
from tiebreaker.security.sessions import COOKIE, csrf_token

PASSPHRASE = "correct horse battery staple"  # noqa: S105 - invented for tests


class FakeClock:
    def __init__(self) -> None:
        self.moment = datetime(2026, 1, 1, 12, 0, 0, tzinfo=UTC)

    def now(self) -> datetime:
        return self.moment

    def advance(self, **delta: float) -> None:
        self.moment += timedelta(**delta)


def cheap_hasher() -> argon2.PasswordHasher:
    return argon2.PasswordHasher(time_cost=1, memory_cost=8, parallelism=1)


_LOOPBACK = frozenset({"127.0.0.1", "::1", "localhost"})


@pytest.fixture(autouse=True)
def no_network(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    """No test reaches beyond this machine, even if the code swallows the error."""
    tried: list[str] = []
    resolve = socket.getaddrinfo
    connect = socket.socket.connect

    def guarded_resolve(host: object, *args: object, **kwargs: object) -> object:
        name = host.decode() if isinstance(host, bytes) else host
        if name is not None and name not in _LOOPBACK:
            tried.append(str(name))
            raise OSError("Tests may not use the network")
        return resolve(host, *args, **kwargs)  # type: ignore[arg-type]

    def guarded_connect(self: socket.socket, address: object) -> None:
        inet = self.family in (socket.AF_INET, socket.AF_INET6)
        if inet and isinstance(address, tuple) and address[0] not in _LOOPBACK:
            tried.append(str(address[0]))
            raise OSError("Tests may not use the network")
        connect(self, address)  # type: ignore[arg-type]

    monkeypatch.setattr(socket, "getaddrinfo", guarded_resolve)
    monkeypatch.setattr(socket.socket, "connect", guarded_connect)
    yield
    assert tried == [], "a test tried to use the network"


def setup_code(app: FastAPI) -> str:
    code = app.state.setup_code._code
    assert isinstance(code, str) and re.fullmatch(r"[0-9a-f]{16}", code)
    return code


def _add_csrf_header(request: httpx2.Request) -> None:
    """Do what the web app does: send the value bound to the current session."""
    if HEADER in request.headers:
        return
    cookies = SimpleCookie(request.headers.get("cookie", ""))
    session = cookies.get(COOKIE)
    request.headers[HEADER] = csrf_token(session.value) if session else "no-session"


def make_client(app: FastAPI, base_url: str = "http://testserver") -> TestClient:
    client = TestClient(app, base_url=base_url)
    client.event_hooks = {"request": [_add_csrf_header]}
    return client


@dataclass
class Account:
    user_id: str
    csrf: str


def claim(client: TestClient, app: FastAPI, username: str = "first") -> Account:
    """Create the first account and leave the client signed in."""
    response = client.post(
        "/api/v1/setup",
        json={
            "code": setup_code(app),
            "username": username,
            "display_name": username.title(),
            "password": PASSPHRASE,
        },
    )
    assert response.status_code == 201, response.text
    return Account(response.json()["user"]["id"], response.json()["csrf_token"])


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    return Settings(config_dir=tmp_path)


@pytest.fixture
def clock() -> FakeClock:
    return FakeClock()


@pytest.fixture
def app(settings: Settings, clock: FakeClock) -> FastAPI:
    return create_app(settings, clock=clock, hasher=cheap_hasher(), background=False)


@pytest.fixture
def client(app: FastAPI) -> Iterator[TestClient]:
    with make_client(app) as test_client:
        yield test_client


@pytest.fixture
def raw_client(app: FastAPI) -> Iterator[TestClient]:
    """A client that adds nothing, for playing the attacker."""
    with TestClient(app, base_url="http://tiebreaker.example.test") as test_client:
        yield test_client


@pytest.fixture
def account(client: TestClient, app: FastAPI) -> Account:
    return claim(client, app)
