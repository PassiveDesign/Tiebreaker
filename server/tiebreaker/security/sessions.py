"""Server-side sessions. Only the SHA-256 of a session token is stored."""

import hashlib
import hmac
import secrets
import sqlite3
from dataclasses import dataclass
from datetime import datetime
from typing import Annotated, Any

from fastapi import Depends, Request, Response

from tiebreaker.clock import ClockDep
from tiebreaker.db import Database, DatabaseDep
from tiebreaker.errors import api_error

COOKIE = "tiebreaker_session"
_DAY = 24 * 60 * 60
IDLE_SECONDS = 30 * _DAY
TOTAL_SECONDS = 180 * _DAY
_TOUCH_SECONDS = 60 * 60


@dataclass(frozen=True)
class SignedInUser:
    id: str
    username: str
    display_name: str
    is_admin: bool
    version: int
    token: str

    def public(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "username": self.username,
            "display_name": self.display_name,
            "is_admin": self.is_admin,
            "version": self.version,
        }


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def csrf_token(token: str) -> str:
    """The header value bound to one session."""
    return hmac.new(token.encode(), b"csrf", hashlib.sha256).hexdigest()


def create_session(connection: sqlite3.Connection, user_id: str, now: datetime) -> str:
    """Add a session inside the caller's write transaction and drop expired ones."""
    seconds = int(now.timestamp())
    connection.execute(
        "DELETE FROM sessions WHERE last_seen_at <= ? OR created_at <= ?",
        (seconds - IDLE_SECONDS, seconds - TOTAL_SECONDS),
    )
    token = secrets.token_urlsafe(32)
    connection.execute(
        "INSERT INTO sessions (token_hash, user_id, created_at, last_seen_at) VALUES (?, ?, ?, ?)",
        (token_hash(token), user_id, seconds, seconds),
    )
    return token


def set_cookie(response: Response, request: Request, token: str) -> None:
    response.set_cookie(
        COOKIE,
        token,
        max_age=TOTAL_SECONDS,
        path="/",
        httponly=True,
        samesite="lax",
        secure=request.url.scheme == "https",
    )


def clear_cookie(response: Response, request: Request) -> None:
    response.delete_cookie(
        COOKIE,
        path="/",
        httponly=True,
        samesite="lax",
        secure=request.url.scheme == "https",
    )


def _live_row(database: Database, token: str, now: int) -> sqlite3.Row | None:
    """The user and times of a session that has not expired."""
    with database.read() as connection:
        row: sqlite3.Row | None = connection.execute(
            "SELECT u.id, u.username, u.display_name, u.is_admin, u.version,"
            " s.created_at, s.last_seen_at"
            " FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?",
            (token_hash(token),),
        ).fetchone()
    if (
        row is None
        or now - row["last_seen_at"] >= IDLE_SECONDS
        or now - row["created_at"] >= TOTAL_SECONDS
    ):
        return None
    return row


def is_live(database: Database, token: str, now: datetime) -> bool:
    return _live_row(database, token, int(now.timestamp())) is not None


def current_user(request: Request, database: DatabaseDep, clock: ClockDep) -> SignedInUser:
    not_signed_in = api_error(401, "not_signed_in", "Sign in first")
    token = request.cookies.get(COOKIE)
    if not token:
        raise not_signed_in
    now = int(clock.now().timestamp())
    row = _live_row(database, token, now)
    if row is None:
        raise not_signed_in
    if now - row["last_seen_at"] >= _TOUCH_SECONDS:
        with database.write() as connection:
            connection.execute(
                "UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?",
                (now, token_hash(token)),
            )
    return SignedInUser(
        id=row["id"],
        username=row["username"],
        display_name=row["display_name"],
        is_admin=bool(row["is_admin"]),
        version=row["version"],
        token=token,
    )


CurrentUser = Annotated[SignedInUser, Depends(current_user)]
