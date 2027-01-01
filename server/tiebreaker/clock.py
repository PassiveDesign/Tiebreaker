"""The current time, replaceable in tests."""

from datetime import UTC, datetime
from typing import Annotated, Protocol, cast

from fastapi import Depends, Request


class Clock(Protocol):
    def now(self) -> datetime:
        """The current time in UTC."""
        ...


class SystemClock:
    def now(self) -> datetime:
        return datetime.now(UTC)


def format_time(moment: datetime) -> str:
    """The stored text form: ``YYYY-MM-DDTHH:MM:SSZ``."""
    return moment.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def get_clock(request: Request) -> Clock:
    return cast(Clock, request.app.state.clock)


ClockDep = Annotated[Clock, Depends(get_clock)]
