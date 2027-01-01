"""Health check."""

import sqlite3

from fastapi import APIRouter

from tiebreaker import __version__
from tiebreaker.db import DatabaseDep
from tiebreaker.errors import api_error

router = APIRouter()


@router.get("/api/health")
def health(database: DatabaseDep) -> dict[str, str]:
    try:
        with database.read() as connection:
            connection.execute("SELECT 1").fetchone()
    except sqlite3.Error:
        raise api_error(503, "database_unavailable", "The database cannot be read") from None
    return {"status": "ok", "version": __version__}
