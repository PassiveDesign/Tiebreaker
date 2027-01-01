"""One program at a time on a configuration folder."""

import errno
import fcntl
import logging
import os
import time
from pathlib import Path

logger = logging.getLogger("tiebreaker")

LOCK = ".running"
_HELD_BY_ANOTHER = (errno.EAGAIN, errno.EACCES)


class InUse(Exception):
    """Another process holds the lock."""


def hold(config_dir: Path, wait: float = 0) -> int:
    """Lock the folder until this process ends, or raise ``InUse`` after ``wait`` seconds.

    Returns the open file, which keeps the lock for as long as it is open.
    """
    handle = os.open(config_dir / LOCK, os.O_RDWR | os.O_CREAT, 0o600)
    until = time.monotonic() + wait
    while True:
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as error:
            if error.errno not in _HELD_BY_ANOTHER:
                logger.warning("This file system cannot lock /config, so nothing is checked")
                return handle
            if time.monotonic() >= until:
                os.close(handle)
                raise InUse from None
            time.sleep(0.2)
        else:
            return handle
