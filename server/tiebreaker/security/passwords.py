"""Argon2id password hashing."""

import secrets
import threading
from typing import Annotated, cast

import argon2
from argon2.exceptions import InvalidHashError, VerificationError
from fastapi import Depends, Request

MIN_LENGTH = 15
MAX_LENGTH = 128


class Passwords:
    def __init__(self, hasher: argon2.PasswordHasher | None = None) -> None:
        self._hasher = hasher or argon2.PasswordHasher()
        # Each default hash uses 64 MiB, so only two run at once.
        self._slots = threading.BoundedSemaphore(2)
        # Verified against when the username is unknown, so both cases cost the same.
        self._dummy = self.hash(secrets.token_urlsafe(32))

    def hash(self, password: str) -> str:
        with self._slots:
            return self._hasher.hash(password)

    def verify(self, stored: str | None, password: str) -> bool:
        with self._slots:
            try:
                self._hasher.verify(stored if stored is not None else self._dummy, password)
            except (VerificationError, InvalidHashError):
                return False
        return stored is not None

    def needs_rehash(self, stored: str) -> bool:
        return self._hasher.check_needs_rehash(stored)


def get_passwords(request: Request) -> Passwords:
    return cast(Passwords, request.app.state.passwords)


PasswordsDep = Annotated[Passwords, Depends(get_passwords)]
