"""The one shape of error this application raises."""

from collections.abc import Mapping
from typing import Any

from fastapi import HTTPException


def api_error(
    status: int,
    code: str,
    message: str,
    *,
    headers: Mapping[str, str] | None = None,
    **extra: Any,
) -> HTTPException:
    return HTTPException(
        status,
        {"code": code, "message": message, **extra},
        headers=dict(headers) if headers else None,
    )
