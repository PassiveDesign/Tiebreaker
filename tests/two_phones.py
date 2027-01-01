"""Two logins, each scoring on a phone of their own."""

from typing import Any

from fastapi import FastAPI
from fastapi.testclient import TestClient

from tests.conftest import PASSPHRASE, make_client


def second_login(app: FastAPI, first: TestClient) -> TestClient:
    made = first.post(
        "/api/v1/users",
        json={"username": "second", "display_name": "Second", "password": PASSPHRASE},
    )
    assert made.status_code == 201, made.text
    client = make_client(app)
    signed = client.post("/api/v1/session", json={"username": "second", "password": PASSPHRASE})
    assert signed.status_code == 200
    return client


def add(client: TestClient, kind: str, name: str, **over: Any) -> str:
    made = client.post(f"/api/v1/{kind}", json={"name": name} | over)
    assert made.status_code == 201, made.text
    found: str = made.json()["id"]
    return found
