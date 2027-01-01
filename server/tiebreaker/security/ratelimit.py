"""A sliding-window limit on attempts, held in memory (one process)."""

import math
import threading
from collections import OrderedDict
from collections.abc import Sequence
from typing import Annotated, cast

from fastapi import Depends, Request

from tiebreaker.clock import Clock

WINDOW_SECONDS = 15 * 60
MAX_KEYS = 10_000

Key = tuple[str, str]


class SlidingWindowLimiter:
    def __init__(self, clock: Clock, *, max_keys: int = MAX_KEYS) -> None:
        self._clock = clock
        self._max_keys = max_keys
        self._lock = threading.Lock()
        # Ordered from least to most recently counted.
        self._attempts: OrderedDict[Key, list[float]] = OrderedDict()

    def attempt(self, limits: Sequence[tuple[Key, int]]) -> int | None:
        """Count one attempt against every key, or none of them.

        Returns ``None`` when allowed, otherwise the seconds to wait.
        """
        with self._lock:
            now = self._clock.now().timestamp()
            wait = 0.0
            for key, limit in limits:
                live = self._live(key, now)
                if len(live) >= limit:
                    wait = max(wait, live[-limit] + WINDOW_SECONDS - now)
            if wait > 0:
                return max(1, math.ceil(wait))
            for key, _ in limits:
                if key not in self._attempts:
                    self._make_room(now)
                    self._attempts[key] = []
                self._attempts[key].append(now)
                self._attempts.move_to_end(key)
            return None

    def clear(self, key: Key) -> None:
        with self._lock:
            self._attempts.pop(key, None)

    def refund(self, key: Key) -> None:
        """Take back the latest attempt."""
        with self._lock:
            attempts = self._attempts.get(key)
            if attempts:
                attempts.pop()
                if not attempts:
                    del self._attempts[key]

    def __len__(self) -> int:
        with self._lock:
            return len(self._attempts)

    def _live(self, key: Key, now: float) -> list[float]:
        attempts = self._attempts.get(key)
        if attempts is None:
            return []
        attempts[:] = [moment for moment in attempts if moment > now - WINDOW_SECONDS]
        if not attempts:
            del self._attempts[key]
        return attempts

    def _make_room(self, now: float) -> None:
        if len(self._attempts) < self._max_keys:
            return
        for key in list(self._attempts):
            self._live(key, now)
        while len(self._attempts) >= self._max_keys:
            self._attempts.popitem(last=False)


def get_limiter(request: Request) -> SlidingWindowLimiter:
    return cast(SlidingWindowLimiter, request.app.state.limiter)


LimiterDep = Annotated[SlidingWindowLimiter, Depends(get_limiter)]
