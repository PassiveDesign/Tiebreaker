"""The service worker is served as JavaScript, fresh each time, under the content policy."""

from pathlib import Path

from fastapi.testclient import TestClient

from tests.conftest import cheap_hasher
from tiebreaker.app import create_app
from tiebreaker.config import Settings


def test_the_worker_is_never_kept_by_a_cache(tmp_path: Path) -> None:
    built = tmp_path / "dist"
    built.mkdir()
    (built / "index.html").write_text("<title>Tiebreaker</title>", "utf-8")
    (built / "sw.js").write_text("// worker", "utf-8")
    settings = Settings(config_dir=tmp_path / "config")
    with TestClient(create_app(settings, hasher=cheap_hasher(), web_dir=built)) as client:
        reply = client.get("/sw.js")
    assert reply.status_code == 200
    assert reply.headers["content-type"].split(";")[0].endswith("javascript")
    assert reply.headers["cache-control"] == "no-cache"
    assert "script-src 'self'" in reply.headers["content-security-policy"]
