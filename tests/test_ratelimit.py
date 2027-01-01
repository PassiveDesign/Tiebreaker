import threading
from typing import Any, Literal

import argon2
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware

from tests.conftest import PASSPHRASE, FakeClock, claim, make_client
from tiebreaker.app import create_app
from tiebreaker.config import Settings
from tiebreaker.security.ratelimit import SlidingWindowLimiter

WRONG = "wrong guess"


class CountingHasher(argon2.PasswordHasher):
    def __init__(self) -> None:
        super().__init__(time_cost=1, memory_cost=8, parallelism=1)
        self.verifications = 0
        self._count = threading.Lock()

    def verify(self, hash: str | bytes, password: str | bytes) -> Literal[True]:
        with self._count:
            self.verifications += 1
        return super().verify(hash, password)


@pytest.fixture
def hasher() -> CountingHasher:
    return CountingHasher()


@pytest.fixture
def app(settings: Settings, clock: FakeClock, hasher: CountingHasher) -> FastAPI:
    app = create_app(settings, clock=clock, hasher=hasher)
    claim(make_client(app), app)
    return app


def sign_in(client: TestClient, username: str = "first", password: str = PASSPHRASE) -> Any:
    return client.post("/api/v1/session", json={"username": username, "password": password})


def fail(client: TestClient, times: int, username: str = "first") -> list[int]:
    return [sign_in(client, username, WRONG).status_code for _ in range(times)]


@pytest.mark.parametrize("username", ["first", "nobody"])
def test_eleventh_attempt_is_refused_without_hashing(
    app: FastAPI, hasher: CountingHasher, username: str
) -> None:
    client = make_client(app)
    assert fail(client, 10, username) == [401] * 10
    seen = hasher.verifications
    response = sign_in(client, username.upper())
    assert response.status_code == 429
    assert response.json()["detail"]["code"] == "too_many_attempts"
    assert response.headers["retry-after"] == "900"
    assert hasher.verifications == seen


def test_window_expires(app: FastAPI, clock: FakeClock) -> None:
    client = make_client(app)
    fail(client, 10)
    clock.advance(minutes=14)
    refused = sign_in(client)
    assert (refused.status_code, refused.headers["retry-after"]) == (429, "60")
    clock.advance(minutes=1)
    assert sign_in(client).status_code == 200


def test_success_clears_the_username(app: FastAPI) -> None:
    client = make_client(app)
    fail(client, 9)
    assert sign_in(client).status_code == 200
    assert fail(client, 10) == [401] * 10


def test_address_limit_covers_all_usernames(app: FastAPI) -> None:
    client = make_client(app)
    for number in range(30):
        assert fail(client, 1, f"name{number}") == [401]
    assert sign_in(client).status_code == 429


def test_success_refunds_the_address(app: FastAPI) -> None:
    client = make_client(app)
    for _ in range(40):
        assert sign_in(client).status_code == 200


def test_setup_is_limited(settings: Settings, clock: FakeClock) -> None:
    app = create_app(settings, clock=clock, hasher=CountingHasher())
    client = make_client(app)
    body = {"username": "a", "display_name": "A", "password": PASSPHRASE, "code": "0" * 16}
    statuses = [client.post("/api/v1/setup", json=body).status_code for _ in range(11)]
    assert statuses == [403] * 10 + [429]
    with pytest.raises(AssertionError):
        claim(client, app)


def test_parallel_guesses_cannot_slip_through(app: FastAPI, hasher: CountingHasher) -> None:
    before = hasher.verifications
    barrier = threading.Barrier(20, timeout=10)
    statuses: list[int] = []

    def guess() -> None:
        client = make_client(app)
        barrier.wait()
        statuses.append(sign_in(client, password=WRONG).status_code)

    threads = [threading.Thread(target=guess) for _ in range(20)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert sorted(statuses) == [401] * 10 + [429] * 10
    assert hasher.verifications - before == 10


def test_existing_session_keeps_working(app: FastAPI) -> None:
    member = make_client(app)
    assert sign_in(member).status_code == 200
    fail(make_client(app), 11)
    assert member.get("/api/v1/session").status_code == 200


def test_forwarded_address_is_used_only_from_a_trusted_proxy(app: FastAPI) -> None:
    proxied: Any = ProxyHeadersMiddleware(app, trusted_hosts=["192.0.2.10"])  # type: ignore[arg-type]

    def attempt(peer: str, forwarded: str, number: int) -> int:
        client = TestClient(proxied, client=(peer, 4000))
        response = client.post(
            "/api/v1/session",
            json={"username": f"name{number}", "password": WRONG},
            headers={"X-Tiebreaker-CSRF": "1", "X-Forwarded-For": forwarded},
        )
        return response.status_code

    # An untrusted peer cannot escape its limit by claiming other addresses.
    statuses = [attempt("192.0.2.99", f"198.51.100.{n}", n) for n in range(31)]
    assert statuses == [401] * 30 + [429]
    # Behind the trusted proxy each real address has its own limit.
    statuses = [attempt("192.0.2.10", "198.51.100.200", 100 + n) for n in range(31)]
    assert statuses == [401] * 30 + [429]
    assert attempt("192.0.2.10", "198.51.100.201", 200) == 401


def test_keys_are_bounded(clock: FakeClock) -> None:
    limiter = SlidingWindowLimiter(clock, max_keys=3)
    for name in "abcde":
        assert limiter.attempt([(("username", name), 1)]) is None
    assert len(limiter) == 3
    assert limiter.attempt([(("username", "e"), 1)]) is not None
    assert limiter.attempt([(("username", "a"), 1)]) is None
    clock.advance(minutes=15)
    assert limiter.attempt([(("username", "f"), 1)]) is None
    assert len(limiter) == 1
