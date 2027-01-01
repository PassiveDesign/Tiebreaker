"""Run the server: ``python -m tiebreaker``."""

import argparse
import logging
import os
import sys
from datetime import UTC
from pathlib import Path

import uvicorn

from tiebreaker import restore, running
from tiebreaker.app import create_app
from tiebreaker.backups import Backup, BackupError, Backups, words_for_bytes
from tiebreaker.clock import SystemClock, format_time
from tiebreaker.config import ConfigError, load_settings

WAIT_FOR_THE_OTHER = 10


def _line(backup: Backup) -> str:
    return (
        f"{backup.name}  {format_time(backup.made_at)}  {words_for_bytes(backup.bytes)}"
        f"  {backup.counts.get('plays', 0)} plays  {backup.counts.get('games', 0)} games"
    )


def list_backups(config_dir: Path) -> None:
    """Safe while the server runs: it only reads."""
    backups = Backups(config_dir, SystemClock(), UTC, "UTC")
    good = backups.good()
    print("\n".join(map(_line, good)) if good else "There is no good backup")
    for name in backups.damaged():
        print(f"{name}  damaged")


def run_restore(config_dir: Path, which: str) -> None:
    try:
        print(restore.restore(config_dir, which, SystemClock()))
    except restore.Refused as error:
        print(f"{error}. Nothing was changed.", file=sys.stderr)
        raise SystemExit(1) from None
    except OSError as error:
        print(f"The restore did not finish ({error}). Run it again.", file=sys.stderr)
        raise SystemExit(1) from None


def main() -> None:
    parser = argparse.ArgumentParser(prog="tiebreaker")
    parser.add_argument("--config-dir", type=Path, default=Path("/config"))
    commands = parser.add_subparsers(dest="command")
    commands.add_parser("backups", help="list the backups")
    restoring = commands.add_parser("restore", help="restore a backup, with the server stopped")
    restoring.add_argument("which", help="latest, before-upgrade or the name of a backup")
    args = parser.parse_args()
    if args.command == "backups":
        return list_backups(args.config_dir)
    if args.command == "restore":
        return run_restore(args.config_dir, args.which)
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
        print("Another Tiebreaker, or a restore, is using /config", file=sys.stderr)
        raise SystemExit(1) from None
    if restore.unfinished(settings.config_dir):
        print("A restore was not finished. Run it again", file=sys.stderr)
        raise SystemExit(1)
    try:
        app = create_app(settings)
    except BackupError as error:
        print(
            f"The upgrade was stopped, because the backup before it failed: {error}. Nothing was"
            " changed: put the previous version back, or fix this and start again.",
            file=sys.stderr,
        )
        raise SystemExit(1) from None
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
