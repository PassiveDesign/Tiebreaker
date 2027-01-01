"""Refuse oversized bodies and text that cannot be stored, before routing.

A pure ASGI middleware. It reads the whole body of every request that may change data,
checks it, and replays it to the application.
"""

import json
import math
import re

import anyio.to_thread
from starlette.datastructures import Headers
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from tiebreaker.errors import api_error
from tiebreaker.security.sessions import COOKIE, is_live

MAX_BYTES = 1024 * 1024
# A long history is a large file. Only somebody signed in may send that much.
LARGE_BYTES = 32 * 1024 * 1024
LARGE_PATHS = frozenset({"/api/v1/imports", "/api/v1/imports/preview"})
# Far more than any record needs. The C parser recurses once per level, and on Alpine's
# small thread stacks deep nesting ends the process before RecursionError is raised.
MAX_DEPTH = 100
_SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})
_SURROGATE = re.compile("[\ud800-\udfff]")
# A whole string, closed or not, or one bracket. Possessive, so it cannot backtrack.
_STRING_OR_BRACKET = re.compile(r'"(?:[^"\\]++|\\.)*+(?:"|\\?\Z)|[\[\]{}]', re.DOTALL)


def _is_json(content_type: str) -> bool:
    media = content_type.partition(";")[0].strip().lower()
    return media == "application/json" or media.endswith("+json")


def _not_a_number(_: str) -> float:
    raise ValueError("not a JSON number")


def _too_deep(text: str) -> bool:
    depth = 0
    for found in _STRING_OR_BRACKET.finditer(text):
        token = found[0]
        if token in ("[", "{"):
            depth += 1
            if depth > MAX_DEPTH:
                return True
        elif token in ("]", "}"):
            depth -= 1
    return False


def parse_json(body: bytes) -> object:
    """Read JSON as the application will, or raise ``ValueError``."""
    # Decoded first, so that the depth is counted in any encoding the parser accepts.
    text = body.decode(json.detect_encoding(body), "surrogatepass")
    return parse_text(text)


def parse_text(text: str) -> object:
    """Read JSON text, no deeper than ``MAX_DEPTH`` and without ``NaN``."""
    if _too_deep(text):
        raise ValueError("nested too deeply")
    return json.loads(text, parse_constant=_not_a_number)


def usable(value: object) -> bool:
    """No lone surrogate in any key or value, and no infinite or missing number."""
    pending = [value]
    while pending:
        item = pending.pop()
        if isinstance(item, str):
            if _SURROGATE.search(item):
                return False
        elif isinstance(item, float):
            if not math.isfinite(item):
                return False
        elif isinstance(item, dict):
            pending.extend(item.keys())
            pending.extend(item.values())
        elif isinstance(item, list):
            pending.extend(item)
    return True


async def _refuse(
    status: int, code: str, message: str, scope: Scope, receive: Receive, send: Send
) -> None:
    error = api_error(status, code, message)
    response = JSONResponse({"detail": error.detail}, status_code=error.status_code)
    await response(scope, receive, send)


async def _limit(scope: Scope) -> int:
    if scope["path"] not in LARGE_PATHS:
        return MAX_BYTES
    token = Request(scope).cookies.get(COOKIE)
    if not token:
        return MAX_BYTES
    state = scope["app"].state
    live = await anyio.to_thread.run_sync(is_live, state.database, token, state.clock.now())
    return LARGE_BYTES if live else MAX_BYTES


class BodyGuard:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or scope["method"] in _SAFE_METHODS:
            await self.app(scope, receive, send)
            return

        headers = Headers(scope=scope)
        limit = await _limit(scope)
        too_large = (413, "too_large", "That is too much to send at once")
        length = headers.get("content-length", "")
        if length.isdecimal() and int(length) > limit:
            await _refuse(*too_large, scope, receive, send)
            return
        body = bytearray()
        more = True
        while more:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            body += message.get("body", b"")
            more = message.get("more_body", False)
            if len(body) > limit:
                await _refuse(*too_large, scope, receive, send)
                return

        if body and _is_json(headers.get("content-type", "")):
            try:
                value = parse_json(bytes(body))
            except (ValueError, RecursionError):
                await _refuse(422, "bad_json", "That is not valid JSON", scope, receive, send)
                return
            if not usable(value):
                await _refuse(
                    422,
                    "bad_text",
                    "Some of that text or a number cannot be stored",
                    scope,
                    receive,
                    send,
                )
                return

        replayed = False

        async def replay() -> Message:
            nonlocal replayed
            if replayed:
                return await receive()
            replayed = True
            return {"type": "http.request", "body": bytes(body), "more_body": False}

        await self.app(scope, replay, send)
