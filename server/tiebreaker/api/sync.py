"""The sync feed: one item per committed write, in commit order.

A client stores ``next`` and passes it back as ``since``. Items are read by sequence
number, never by offset, so writes made between pages cannot shift them.
"""

import json
import re
from typing import Annotated, Any

from fastapi import APIRouter, Query

from tiebreaker.db import DatabaseDep
from tiebreaker.errors import api_error
from tiebreaker.security.sessions import CurrentUser

router = APIRouter(prefix="/api/v1")

_CURSOR = re.compile(r"([0-9a-f]{32}):([0-9]{1,18})")


@router.get("/sync")
def sync(
    user: CurrentUser,
    database: DatabaseDep,
    since: str | None = None,
    limit: Annotated[int, Query(ge=1, le=500)] = 200,
) -> dict[str, Any]:
    with database.read() as connection:
        feed_id = connection.execute("SELECT value FROM meta WHERE key = 'feed_id'").fetchone()[0]
        after = 0
        if since is not None and since != "0":
            match = _CURSOR.fullmatch(since)
            if not match:
                raise api_error(422, "bad_cursor", "That is not a sync cursor")
            after = int(match[2])
            highest = connection.execute("SELECT COALESCE(MAX(seq), 0) FROM changes").fetchone()[0]
            if match[1] != feed_id or after > highest:
                raise api_error(410, "resync_required", "Start the sync again from the beginning")
        rows = connection.execute(
            "SELECT seq, entity_type, entity_id, op, version, data FROM changes"
            " WHERE seq > ? ORDER BY seq LIMIT ?",
            (after, limit + 1),
        ).fetchall()
        page = rows[:limit]
        last = page[-1]["seq"] if page else after
        remaining = connection.execute(
            "SELECT COUNT(*) FROM changes WHERE seq > ?", (last,)
        ).fetchone()[0]
    return {
        "changes": [
            {
                "seq": row["seq"],
                "type": row["entity_type"],
                "id": row["entity_id"],
                "op": row["op"],
                "version": row["version"],
                "data": None if row["data"] is None else json.loads(row["data"]),
            }
            for row in page
        ],
        "next": f"{feed_id}:{last}",
        "has_more": len(rows) > limit,
        "remaining": remaining,  # items after this page, for showing progress
    }
