"""Run the server: ``python -m tiebreaker``."""

import argparse
import logging
import os
import sys
from pathlib import Path

import uvicorn

from tiebreaker import running
from tiebreaker.app import create_app
from tiebreaker.config import ConfigError, load_settings

WAIT_FOR_THE_OTHER = 10


def main() -> None:
    parser = argparse.ArgumentParser(prog="tiebreaker")
    parser.add_argument("--config-dir", type=Path, default=Path("/config"))
    args = parser.parse_args()
    try:
        settings = load_settings(os.environ, args.config_dir)
    except ConfigError as error:
        print(f"Configuration error: {error}", file=sys.stderr)
        raise SystemExit(2) from None
    logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
    proxies = list(settings.trusted_proxies)
    settings.config_dir.mkdir(parents=True, exist_ok=True)
    try:
        held = running.hold(settings.config_dir, wait=WAIT_FOR_THE_OTHER)
    except running.InUse:
        print("Another Tiebreaker is using /config", file=sys.stderr)
        raise SystemExit(1) from None
    app = create_app(settings)
    uvicorn.run(
        app,
        host="0.0.0.0",  # noqa: S104 - the container publishes this port
        port=settings.port,
        workers=1,
        timeout_graceful_shutdown=8,
        server_header=False,
        proxy_headers=bool(proxies),
        # Always explicit, so an inherited FORWARDED_ALLOW_IPS has no effect.
        forwarded_allow_ips=proxies if proxies else "",
    )
    os.close(held)


if __name__ == "__main__":
    main()
