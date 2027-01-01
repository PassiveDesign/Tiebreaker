"""Build the application."""

from pathlib import Path

import argon2
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from tiebreaker import __version__
from tiebreaker.api import accounts, health, imports, overview, plays, sync
from tiebreaker.clock import Clock, SystemClock
from tiebreaker.config import Settings
from tiebreaker.db import Database
from tiebreaker.migrate import migrate
from tiebreaker.security.body import BodyGuard
from tiebreaker.security.csrf import CsrfMiddleware
from tiebreaker.security.headers import SecurityHeaders
from tiebreaker.security.passwords import Passwords
from tiebreaker.security.ratelimit import SlidingWindowLimiter
from tiebreaker.security.setup_code import SetupCode

WEB_DIR = Path(__file__).parents[2] / "web" / "dist"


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
) -> FastAPI:
    app = FastAPI(
        title="Tiebreaker",
        version=__version__,
        docs_url=None,
        redoc_url=None,
        openapi_url="/api/openapi.json",
    )
    app.add_exception_handler(RequestValidationError, _bad_request)
    # The last one added is outermost: the cross-site check refuses first.
    app.add_middleware(BodyGuard)
    app.add_middleware(CsrfMiddleware)
    app.add_middleware(SecurityHeaders)
    app.state.settings = settings
    app.state.clock = clock or SystemClock()
    settings.config_dir.mkdir(parents=True, exist_ok=True)
    database = Database(settings.config_dir / "tiebreaker.db")
    migrate(database.path)
    app.state.database = database
    app.state.passwords = Passwords(hasher)
    app.state.limiter = SlidingWindowLimiter(app.state.clock)
    app.state.setup_code = SetupCode(database)
    app.include_router(health.router)
    app.include_router(accounts.router)
    app.include_router(sync.router)
    app.include_router(imports.router)
    app.include_router(plays.router)
    app.include_router(overview.router)

    # After the routers, so that the API wins. Unknown pages get the app itself.
    built = web_dir or WEB_DIR
    if (built / "index.html").is_file():
        app.frontend("/", directory=built, fallback="index.html")

    return app
