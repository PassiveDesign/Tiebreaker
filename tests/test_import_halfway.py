"""An import stopped half-way leaves the database unchanged."""

import os
import subprocess
import sys
from pathlib import Path

import pytest
from fastapi import FastAPI

from tests import exports
from tests.conftest import PASSPHRASE, cheap_hasher, claim, make_client
from tiebreaker import store
from tiebreaker.app import create_app
from tiebreaker.config import Settings

ROOT = Path(__file__).parents[1]
STOP_AT = 5

# The server in a process of its own, which ends itself in the middle of the fifth play.
_KILLED = f"""
import os, sys
from pathlib import Path
from tests import exports
from tests.conftest import PASSPHRASE, cheap_hasher, make_client
from tiebreaker import store
from tiebreaker.app import create_app
from tiebreaker.config import Settings

real, calls = store.add_play, []

def add_play(*args):
    calls.append(1)
    real(*args)
    if len(calls) == {STOP_AT}:
        print("stopping", flush=True)
        os._exit(9)

app = create_app(Settings(config_dir=Path(sys.argv[1])), hasher=cheap_hasher())
client = make_client(app)
signed_in = client.post("/api/v1/session", json={{"username": "first", "password": PASSPHRASE}})
assert signed_in.status_code == 200
text = exports.text_of(exports.everything())
digest = client.post("/api/v1/imports/preview", json={{"text": text}}).json()["digest"]
store.add_play = add_play
client.post("/api/v1/imports", json={{"text": text, "digest": digest}})
"""


def dump(app: FastAPI) -> dict[str, list[tuple[object, ...]]]:
    """Every table but the sessions, which signing in changes."""
    with app.state.database.read() as connection:
        names = connection.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
        return {
            table: [tuple(row) for row in connection.execute(f"SELECT * FROM {table}")]  # noqa: S608
            for table in sorted(row[0] for row in names.fetchall())
            if table != "sessions"
        }


def test_an_exception_half_way(app: FastAPI, monkeypatch: pytest.MonkeyPatch) -> None:
    client = make_client(app)
    claim(client, app)
    text = exports.text_of(exports.everything())
    digest = client.post("/api/v1/imports/preview", json={"text": text}).json()["digest"]
    before = dump(app)
    real, calls = store.add_play, []

    def add_play(*args: object) -> None:
        calls.append(1)
        real(*args)  # type: ignore[arg-type]
        if len(calls) == STOP_AT:
            raise RuntimeError("stop")

    monkeypatch.setattr(store, "add_play", add_play)
    response = client.post("/api/v1/imports", json={"text": text, "digest": digest})
    assert response.status_code == 500
    assert len(calls) == STOP_AT
    assert dump(app) == before


def test_a_process_ended_half_way(tmp_path: Path) -> None:
    settings = Settings(config_dir=tmp_path)
    first = create_app(settings, hasher=cheap_hasher())
    claim(make_client(first), first)
    before = dump(first)

    env = os.environ | {"PYTHONPATH": os.pathsep.join([str(ROOT / "server"), str(ROOT)])}
    stopped = subprocess.run(  # noqa: S603
        [sys.executable, "-c", _KILLED, str(tmp_path)],
        env=env,
        cwd=ROOT,
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )
    assert (stopped.returncode, stopped.stdout.strip()) == (9, "stopping"), stopped.stderr

    app = create_app(settings, hasher=cheap_hasher())
    assert dump(app) == before
    client = make_client(app)
    client.post("/api/v1/session", json={"username": "first", "password": PASSPHRASE})
    data = exports.everything()
    text = exports.text_of(data)
    digest = client.post("/api/v1/imports/preview", json={"text": text}).json()["digest"]
    done = client.post("/api/v1/imports", json={"text": text, "digest": digest})
    assert done.status_code == 201, done.text
    assert done.json()["added"]["play"] == len(data["plays"])
