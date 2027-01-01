"""Build the application."""

from pathlib import Path

import argon2
from fastapi import FastAPI

from tiebreaker import __version__
from tiebreaker.api import health
from tiebreaker.clock import Clock, SystemClock
from tiebreaker.config import Settings
from tiebreaker.db import Database
from tiebreaker.migrate import migrate

WEB_DIR = Path(__file__).parents[2] / "web" / "dist"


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
    app.state.settings = settings
    app.state.clock = clock or SystemClock()
    settings.config_dir.mkdir(parents=True, exist_ok=True)
    database = Database(settings.config_dir / "tiebreaker.db")
    migrate(database.path)
    app.state.database = database
    app.include_router(health.router)

    # After the routers, so that the API wins. Unknown pages get the app itself.
    built = web_dir or WEB_DIR
    if (built / "index.html").is_file():
        app.frontend("/", directory=built, fallback="index.html")

    return app
