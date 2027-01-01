"""Settings read from the environment."""

import ipaddress
import logging
import re
import zoneinfo
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, tzinfo
from pathlib import Path

logger = logging.getLogger("tiebreaker")

DEFAULT_PORT = 8486


class ConfigError(ValueError):
    """A setting is not usable. The message names the variable, never its value."""


@dataclass(frozen=True)
class Settings:
    config_dir: Path
    port: int = DEFAULT_PORT
    trusted_proxies: tuple[str, ...] = ()
    time_zone: str = "UTC"


def _port(text: str) -> int:
    if not re.fullmatch(r"[0-9]{1,5}", text) or not 1 <= int(text) <= 65535:
        raise ConfigError("TIEBREAKER_PORT must be a number from 1 to 65535")
    return int(text)


def _proxies(text: str) -> tuple[str, ...]:
    proxies = tuple(part.strip() for part in text.split(",") if part.strip())
    for proxy in proxies:
        try:
            ipaddress.ip_network(proxy)
        except ValueError:
            raise ConfigError(
                "TIEBREAKER_TRUSTED_PROXIES must be a comma-separated list of addresses or networks"
            ) from None
    return proxies


def zone(name: str) -> tzinfo:
    return UTC if name == "UTC" else zoneinfo.ZoneInfo(name)


def _time_zone(text: str) -> str:
    try:
        zone(text)
    except (zoneinfo.ZoneInfoNotFoundError, ValueError, OSError):
        # Such a container starts today, so it is not refused.
        logger.warning("TIEBREAKER_TZ names no time zone that is known here; UTC is used")
        return "UTC"
    return text


def load_settings(env: Mapping[str, str], config_dir: Path) -> Settings:
    return Settings(
        config_dir=config_dir,
        port=_port(env.get("TIEBREAKER_PORT") or str(DEFAULT_PORT)),
        trusted_proxies=_proxies(env.get("TIEBREAKER_TRUSTED_PROXIES", "")),
        time_zone=_time_zone(env.get("TIEBREAKER_TZ") or "UTC"),
    )
