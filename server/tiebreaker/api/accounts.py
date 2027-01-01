"""First-run setup, sign-in and users."""

import sqlite3
from datetime import datetime
from typing import Annotated, Any

from fastapi import APIRouter, Request, Response
from pydantic import BaseModel, ConfigDict, StringConstraints

from tiebreaker.clock import ClockDep, format_time
from tiebreaker.db import DatabaseDep
from tiebreaker.errors import api_error
from tiebreaker.ids import canonical_id
from tiebreaker.recorder import record
from tiebreaker.security.passwords import MAX_LENGTH, MIN_LENGTH, Passwords, PasswordsDep
from tiebreaker.security.ratelimit import Key, LimiterDep, SlidingWindowLimiter
from tiebreaker.security.sessions import (
    CurrentUser,
    clear_cookie,
    create_session,
    csrf_token,
    set_cookie,
    token_hash,
)
from tiebreaker.security.setup_code import SetupCodeDep

router = APIRouter(prefix="/api/v1")

# Attempts allowed in one window.
USERNAME_LIMIT = 10
ADDRESS_LIMIT = 30
SETUP_LIMIT = 10

Username = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_.-]{1,32}$")]
DisplayName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]
NewPassword = Annotated[str, StringConstraints(min_length=MIN_LENGTH, max_length=MAX_LENGTH)]


class Body(BaseModel):
    model_config = ConfigDict(extra="forbid")


class NewUser(Body):
    username: Username
    display_name: DisplayName
    password: NewPassword


class Setup(NewUser):
    code: Annotated[str, StringConstraints(strip_whitespace=True, max_length=64)]


class SignIn(Body):
    username: Annotated[str, StringConstraints(max_length=256)]
    password: Annotated[str, StringConstraints(max_length=1024)]


def _public(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "username": row["username"],
        "display_name": row["display_name"],
        "is_admin": bool(row["is_admin"]),
        "version": row["version"],
    }


def _insert_user(
    connection: sqlite3.Connection,
    body: NewUser,
    password_hash: str,
    *,
    is_admin: bool,
    actor_id: str | None,
    now: datetime,
) -> dict[str, Any]:
    """Add a user and record it. The first user is their own actor."""
    user_id = canonical_id(None)
    stamp = format_time(now)
    connection.execute(
        "INSERT INTO users (id, username, display_name, password_hash, is_admin,"
        " created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        (user_id, body.username, body.display_name, password_hash, is_admin, stamp, stamp),
    )
    user = {
        "id": user_id,
        "username": body.username,
        "display_name": body.display_name,
        "is_admin": is_admin,
        "version": 1,
    }
    record(
        connection,
        actor_id=actor_id or user_id,
        at=now,
        entity_type="user",
        entity_id=user_id,
        version=1,
        action="create",
        before=None,
        after=user,
    )
    return user


def _has_users(connection: sqlite3.Connection) -> bool:
    return connection.execute("SELECT 1 FROM users LIMIT 1").fetchone() is not None


def _count_attempt(limiter: SlidingWindowLimiter, limits: list[tuple[Key, int]]) -> None:
    """Count before any hashing, so parallel guesses cannot slip through."""
    wait = limiter.attempt(limits)
    if wait is not None:
        raise api_error(
            429,
            "too_many_attempts",
            "Too many attempts. Try again later",
            headers={"Retry-After": str(wait)},
        )


@router.get("/setup")
def setup_state(database: DatabaseDep) -> dict[str, bool]:
    with database.read() as connection:
        return {"needed": not _has_users(connection)}


@router.post("/setup", status_code=201)
def setup(
    body: Setup,
    request: Request,
    response: Response,
    database: DatabaseDep,
    clock: ClockDep,
    passwords: PasswordsDep,
    setup_code: SetupCodeDep,
    limiter: LimiterDep,
) -> dict[str, Any]:
    done = api_error(409, "setup_done", "The first account already exists")
    with database.read() as connection:
        if _has_users(connection):
            raise done
    _count_attempt(limiter, [(("setup", ""), SETUP_LIMIT)])
    if not setup_code.matches(body.code):
        raise api_error(403, "bad_setup_code", "The setup code is not right")
    password_hash = passwords.hash(body.password)
    now = clock.now()
    with database.write() as connection:
        if _has_users(connection):
            raise done
        user = _insert_user(connection, body, password_hash, is_admin=True, actor_id=None, now=now)
        token = create_session(connection, user["id"], now)
    set_cookie(response, request, token)
    return {"user": user, "csrf_token": csrf_token(token)}


def _verify(database: DatabaseDep, passwords: Passwords, body: SignIn) -> sqlite3.Row:
    with database.read() as connection:
        row: sqlite3.Row | None = connection.execute(
            "SELECT * FROM users WHERE username = ?", (body.username,)
        ).fetchone()
    if not passwords.verify(row["password_hash"] if row else None, body.password) or row is None:
        raise api_error(401, "bad_credentials", "The username or password is not right")
    return row


@router.post("/session")
def sign_in(
    body: SignIn,
    request: Request,
    response: Response,
    database: DatabaseDep,
    clock: ClockDep,
    passwords: PasswordsDep,
    limiter: LimiterDep,
) -> dict[str, Any]:
    name: Key = ("username", body.username.casefold())
    address: Key = ("address", request.client.host if request.client else "unknown")
    _count_attempt(limiter, [(name, USERNAME_LIMIT), (address, ADDRESS_LIMIT)])
    row = _verify(database, passwords, body)
    limiter.clear(name)
    limiter.refund(address)
    stored = row["password_hash"]
    new_hash = passwords.hash(body.password) if passwords.needs_rehash(stored) else None
    with database.write() as connection:
        if new_hash:
            connection.execute(
                "UPDATE users SET password_hash = ? WHERE id = ? AND password_hash = ?",
                (new_hash, row["id"], stored),
            )
        token = create_session(connection, row["id"], clock.now())
    set_cookie(response, request, token)
    return {"user": _public(row), "csrf_token": csrf_token(token)}


@router.get("/session")
def session(user: CurrentUser) -> dict[str, Any]:
    return {"user": user.public(), "csrf_token": csrf_token(user.token)}


@router.delete("/session", status_code=204)
def sign_out(request: Request, user: CurrentUser, database: DatabaseDep) -> Response:
    with database.write() as connection:
        connection.execute("DELETE FROM sessions WHERE token_hash = ?", (token_hash(user.token),))
    response = Response(status_code=204)
    clear_cookie(response, request)
    return response


@router.get("/users")
def list_users(user: CurrentUser, database: DatabaseDep) -> list[dict[str, Any]]:
    with database.read() as connection:
        rows = connection.execute("SELECT * FROM users ORDER BY username").fetchall()
    return [_public(row) for row in rows]


@router.post("/users", status_code=201)
def add_user(
    body: NewUser,
    user: CurrentUser,
    database: DatabaseDep,
    clock: ClockDep,
    passwords: PasswordsDep,
) -> dict[str, Any]:
    if not user.is_admin:
        raise api_error(403, "admin_only", "Only the first account can add people")
    password_hash = passwords.hash(body.password)
    with database.write() as connection:
        taken = connection.execute(
            "SELECT 1 FROM users WHERE username = ?", (body.username,)
        ).fetchone()
        if taken:
            raise api_error(409, "username_taken", "That username is already used")
        return _insert_user(
            connection, body, password_hash, is_admin=False, actor_id=user.id, now=clock.now()
        )
