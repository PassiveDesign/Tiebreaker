"""Refuse requests from other sites that would change data.

A pure ASGI middleware, so it runs before routing and covers every route added later.
"""

import hmac
from urllib.parse import urlsplit

from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from tiebreaker.errors import api_error
from tiebreaker.security.sessions import COOKIE, csrf_token

HEADER = "X-Tiebreaker-CSRF"
_SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})
# Signing in and first-run setup replace any session, so no token is bound yet.
_NO_SESSION_PATHS = frozenset({"/api/v1/session", "/api/v1/setup"})
_DEFAULT_PORTS = {"http": 80, "https": 443}


def _same_host(origin: str, host: str) -> bool:
    """Compare host and port, not the scheme, ignoring default ports."""
    try:
        source = urlsplit(origin)
        target = urlsplit(f"//{host}")
        default = _DEFAULT_PORTS.get(source.scheme)
        if default is None or not source.hostname:
            return False
        source_port = None if source.port == default else source.port
        target_port = None if target.port == default else target.port
    except ValueError:
        return False
    return (source.hostname, source_port) == (target.hostname, target_port)


def _allowed(request: Request) -> bool:
    headers = request.headers
    if any(site not in ("same-origin", "none") for site in headers.getlist("sec-fetch-site")):
        return False
    host = headers.get("host", "")
    if any(not _same_host(origin, host) for origin in headers.getlist("origin")):
        return False
    sent = headers.get(HEADER, "")
    if not sent:
        return False
    token = request.cookies.get(COOKIE)
    if token is None or (request.method == "POST" and request.url.path in _NO_SESSION_PATHS):
        return True
    return hmac.compare_digest(sent.encode(), csrf_token(token).encode())


class CsrfMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and scope["method"] not in _SAFE_METHODS:
            if not _allowed(Request(scope)):
                error = api_error(
                    403, "cross_site_blocked", "This request did not come from Tiebreaker"
                )
                response = JSONResponse({"detail": error.detail}, status_code=error.status_code)
                await response(scope, receive, send)
                return
        await self.app(scope, receive, send)
