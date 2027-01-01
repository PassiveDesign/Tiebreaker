import json
import tomllib
from pathlib import Path

from fastapi.testclient import TestClient

from tests.conftest import cheap_hasher
from tiebreaker import __version__
from tiebreaker.app import create_app
from tiebreaker.config import Settings


def test_health_returns_version(client: TestClient) -> None:
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "version": __version__}


def test_version_matches_pyproject() -> None:
    pyproject = Path(__file__).parents[1] / "pyproject.toml"
    assert tomllib.loads(pyproject.read_text("utf-8"))["project"]["version"] == __version__


def test_version_matches_the_web_app() -> None:
    package = Path(__file__).parents[1] / "web" / "package.json"
    assert json.loads(package.read_text("utf-8"))["version"] == __version__


def test_openapi_and_no_docs_page(client: TestClient) -> None:
    assert client.get("/api/openapi.json").status_code == 200
    assert client.get("/docs").status_code == 404


def test_the_built_web_app_is_served(tmp_path: Path) -> None:
    built = tmp_path / "dist"
    (built / "assets").mkdir(parents=True)
    (built / "index.html").write_text("<title>Tiebreaker</title>", "utf-8")
    (built / "assets" / "app-1.js").write_text("export {};", "utf-8")
    settings = Settings(config_dir=tmp_path / "config")
    app = create_app(settings, hasher=cheap_hasher(), web_dir=built)
    page = {"Accept": "text/html"}
    with TestClient(app) as client:
        replies = [
            (client.get("/", headers=page), 200),
            (client.get("/settings", headers=page), 200),
            (client.get("/assets/app-1.js"), 200),
            (client.get("/assets/missing.js"), 404),
            (client.get("/docs"), 404),
        ]
    for response, status in replies:
        assert response.status_code == status, response.url
    assert all("<title>Tiebreaker</title>" in response.text for response, _ in replies[:2])
