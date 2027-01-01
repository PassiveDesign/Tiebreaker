"""Downloads of everything."""

from collections.abc import Generator
from pathlib import Path
from typing import cast

import anyio
from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse
from starlette.concurrency import run_in_threadpool
from starlette.types import Receive, Scope, Send

from tiebreaker import export
from tiebreaker.config import zone
from tiebreaker.errors import api_error
from tiebreaker.security.sessions import CurrentUser

router = APIRouter(prefix="/api/v1")


class Download(StreamingResponse):
    """Frees what the source holds, also when the phone goes away half-way.

    Starlette leaves such a generator open until it is collected.
    """

    def __init__(
        self, source: Generator[bytes], held: export.Export, media_type: str, name: str
    ) -> None:
        super().__init__(
            source,
            media_type=media_type,
            headers={
                "Content-Disposition": f'attachment; filename="{name}"',
                "Cache-Control": "no-store",
            },
        )
        self._source = source
        self._held = held

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        try:
            await super().__call__(scope, receive, send)
        finally:
            with anyio.CancelScope(shield=True):
                await run_in_threadpool(self._close)

    def _close(self) -> None:
        self._source.close()
        self._held.close()  # a source never started has nothing that would


def _start(request: Request) -> export.Export:
    state = request.app.state
    try:
        return export.Export(
            cast(Path, state.settings.config_dir), state.exports, state.clock.now()
        )
    except export.Busy:
        raise api_error(
            409, "export_busy", "Two downloads are being made. Try again when one is done"
        ) from None
    except export.NoRoom as error:
        raise api_error(507, "no_room", str(error)) from None


def _date(request: Request, held: export.Export) -> str:
    return held.now.astimezone(zone(request.app.state.settings.time_zone)).date().isoformat()


@router.get("/export/everything.json")
def everything(request: Request, user: CurrentUser) -> Download:
    held = _start(request)
    name = f"tiebreaker-{_date(request, held)}.json"
    return Download(export.everything(held), held, "application/json", name)


@router.get("/export/plays.csv")
def plays(request: Request, user: CurrentUser) -> Download:
    held = _start(request)
    name = f"tiebreaker-plays-{_date(request, held)}.csv"
    return Download(export.plays_csv(held), held, "text/csv; charset=utf-8", name)
