from pathlib import Path

import pytest

from tiebreaker.config import ConfigError, Settings, load_settings


def test_defaults(tmp_path: Path) -> None:
    assert load_settings({}, tmp_path) == Settings(tmp_path, 8486, (), "UTC")


def test_empty_values_mean_default(tmp_path: Path) -> None:
    env = {"TIEBREAKER_PORT": "", "TIEBREAKER_TRUSTED_PROXIES": "", "TIEBREAKER_TZ": ""}
    assert load_settings(env, tmp_path) == Settings(tmp_path)


def test_values_are_read(tmp_path: Path) -> None:
    env = {
        "TIEBREAKER_PORT": "9000",
        "TIEBREAKER_TRUSTED_PROXIES": "192.0.2.1, 198.51.100.0/24",
        "TIEBREAKER_TZ": "Australia/Sydney",
    }
    settings = load_settings(env, tmp_path)
    assert settings.port == 9000
    assert settings.trusted_proxies == ("192.0.2.1", "198.51.100.0/24")
    assert settings.time_zone == "Australia/Sydney"


def test_an_unknown_time_zone_falls_back_to_utc(tmp_path: Path) -> None:
    assert load_settings({"TIEBREAKER_TZ": "Nowhere/Town"}, tmp_path).time_zone == "UTC"


@pytest.mark.parametrize(
    ("name", "value"),
    [
        ("TIEBREAKER_PORT", "0"),
        ("TIEBREAKER_PORT", "65536"),
        ("TIEBREAKER_PORT", "eighty"),
        ("TIEBREAKER_TRUSTED_PROXIES", "*"),
        ("TIEBREAKER_TRUSTED_PROXIES", "192.0.2.1,proxy.example.test"),
    ],
)
def test_bad_values_name_the_variable_only(tmp_path: Path, name: str, value: str) -> None:
    with pytest.raises(ConfigError) as caught:
        load_settings({name: value}, tmp_path)
    assert name in str(caught.value)
    if len(value) > 1:
        assert value not in str(caught.value)
