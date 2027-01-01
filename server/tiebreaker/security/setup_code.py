"""The one-time code that lets the first account be created."""

import hmac
import logging
import secrets
from typing import Annotated, cast

from fastapi import Depends, Request

from tiebreaker.db import Database

logger = logging.getLogger("tiebreaker")


class SetupCode:
    """Held in memory only, so a restart makes a new one."""

    def __init__(self, database: Database) -> None:
        self._code: str | None = None
        with database.read() as connection:
            has_users = connection.execute("SELECT 1 FROM users LIMIT 1").fetchone() is not None
        if not has_users:
            self._code = secrets.token_hex(8)
            logger.info("Tiebreaker setup code: %s", self._code)

    def matches(self, attempt: str) -> bool:
        return self._code is not None and hmac.compare_digest(
            attempt.encode("utf-8", "surrogatepass"), self._code.encode()
        )


def get_setup_code(request: Request) -> SetupCode:
    return cast(SetupCode, request.app.state.setup_code)


SetupCodeDep = Annotated[SetupCode, Depends(get_setup_code)]
