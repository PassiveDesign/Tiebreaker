"""Build the application."""

import asyncio
import contextlib
import logging
from collections.abc import AsyncIterator
from pathlib import Path

import argon2
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from tiebreaker import __version__, export
from tiebreaker import bin as deleted_plays
from tiebreaker.api import (
    accounts,
    additions,
    duplicates,
    health,
    history,
    imports,
    overview,
    plays,
    records,
    sheets,
    sync,
)
from tiebreaker.api import backups as backups_api
from tiebreaker.api import bin as bin_api
from tiebreaker.api import export as export_api
from tiebreaker.api import statistics as statistics_api
from tiebreaker.backups import Backups
from tiebreaker.clock import Clock, SystemClock
from tiebreaker.config import Settings, zone
from tiebreaker.db import Database
from tiebreaker.migrate import migrate
from tiebreaker.security.body import BodyGuard
from tiebreaker.security.csrf import CsrfMiddleware
from tiebreaker.security.headers import SecurityHeaders
from tiebreaker.security.passwords import Passwords
from tiebreaker.security.ratelimit import SlidingWindowLimiter
from tiebreaker.security.setup_code import SetupCode

WEB_DIR = Path(__file__).parents[2] / "web" / "dist"
BACKUP_CHECK_SECONDS = 60.0
PURGE_EVERY_SECONDS = 6 * 3600.0
logger = logging.getLogger("tiebreaker")


async def _back_up_nightly(app: FastAPI) -> None:
    """At 03:30, and within a minute of a start when a night was missed."""
    while True:
        try:
            if await asyncio.to_thread(app.state.backups.due):
                app.state.backups.start("nightly")
        except Exception:
            logger.exception("Whether a backup is due could not be told")
        await asyncio.sleep(BACKUP_CHECK_SECONDS)


async def _purge_forever(app: FastAPI) -> None:
    """Empty old things from the bin, at start and then every six hours."""
    while True:
        try:
            await asyncio.to_thread(deleted_plays.purge, app.state.database, app.state.clock.now())
        except Exception:
            logger.exception("The bin could not be purged")
        await asyncio.sleep(PURGE_EVERY_SECONDS)


@contextlib.asynccontextmanager
async def _lifespan(app: FastAPI) -> AsyncIterator[None]:
    tasks = []
    if app.state.background:
        tasks.append(asyncio.create_task(_back_up_nightly(app)))
        tasks.append(asyncio.create_task(_purge_forever(app)))
    try:
        yield
    finally:
        await asyncio.to_thread(app.state.backups.stop)
        for task in tasks:
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task


async def _bad_request(request: Request, error: Exception) -> JSONResponse:
    """What is wrong and where, without repeating what was sent: it may be a whole export."""
    assert isinstance(error, RequestValidationError)  # noqa: S101 - the only one registered
    detail = [{name: item[name] for name in ("type", "loc", "msg")} for item in error.errors()]
    return JSONResponse({"detail": detail}, status_code=422)


def create_app(
    settings: Settings,
    *,
    clock: Clock | None = None,
    hasher: argon2.PasswordHasher | None = None,
    web_dir: Path | None = None,
    background: bool = True,
) -> FastAPI:
    app = FastAPI(
        title="Tiebreaker",
        version=__version__,
        docs_url=None,
        redoc_url=None,
        openapi_url="/api/openapi.json",
        lifespan=_lifespan,
    )
    app.add_exception_handler(RequestValidationError, _bad_request)
    # The last one added is outermost: the cross-site check refuses first.
    app.add_middleware(BodyGuard)
    app.add_middleware(CsrfMiddleware)
    app.add_middleware(SecurityHeaders)
    app.state.settings = settings
    app.state.clock = clock or SystemClock()
    app.state.background = background
    settings.config_dir.mkdir(parents=True, exist_ok=True)
    export.clean_up(settings.config_dir)
    app.state.exports = export.Places()
    database = Database(settings.config_dir / "tiebreaker.db")
    app.state.backups = Backups(
        settings.config_dir, app.state.clock, zone(settings.time_zone), settings.time_zone
    )
    migrate(database.path, before=lambda: app.state.backups.take("upgrade"))
    app.state.database = database
    app.state.passwords = Passwords(hasher)
    app.state.limiter = SlidingWindowLimiter(app.state.clock)
    app.state.setup_code = SetupCode(database)
    app.include_router(health.router)
    app.include_router(accounts.router)
    app.include_router(sync.router)
    app.include_router(imports.router)
    app.include_router(plays.router)
    app.include_router(history.router)
    app.include_router(records.router)
    app.include_router(sheets.router)
    app.include_router(duplicates.router)
    app.include_router(additions.router)
    app.include_router(bin_api.router)
    app.include_router(statistics_api.router)
    app.include_router(export_api.router)
    app.include_router(overview.router)
    app.include_router(backups_api.router)

    # After the routers, so that the API wins. Unknown pages get the app itself.
    built = web_dir or WEB_DIR
    if (built / "index.html").is_file():
        app.frontend("/", directory=built, fallback="index.html")

    return app
