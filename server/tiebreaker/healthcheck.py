"""Docker health check: exit 0 when ``/api/health`` answers 200."""

import os
import sys
import urllib.request

from tiebreaker.config import DEFAULT_PORT


def main() -> int:
    port = os.environ.get("TIEBREAKER_PORT") or str(DEFAULT_PORT)
    url = f"http://127.0.0.1:{port}/api/health"
    try:
        with urllib.request.urlopen(url, timeout=4) as response:  # noqa: S310 - fixed scheme
            return 0 if response.status == 200 else 1
    except (OSError, ValueError):
        return 1


if __name__ == "__main__":
    sys.exit(main())
