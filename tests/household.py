"""Reaching the API of a household from an invented export."""

from typing import Any

from fastapi.testclient import TestClient

from tests import exports
from tests.test_import_api import send


class House:
    def __init__(self, client: TestClient, data: exports.Json | None = None) -> None:
        self.client = client
        if data is not None:
            assert send(client, data).status_code == 201
        records = client.get("/api/v1/records").json()
        self.ids: dict[str, str] = {
            item["name"]: item["id"]
            for kind in ("games", "players", "places")
            for item in records[kind]
        }

    def listed(self, **params: Any) -> list[dict[str, Any]]:
        response = self.client.get("/api/v1/history", params={"limit": 200} | params)
        assert response.status_code == 200, response.text
        items: list[dict[str, Any]] = response.json()["items"]
        return items

    def play(self, play_id: str) -> dict[str, Any]:
        response = self.client.get(f"/api/v1/plays/{play_id}")
        assert response.status_code == 200, response.text
        play: dict[str, Any] = response.json()["play"]
        return play


def correction(play: dict[str, Any], **over: Any) -> dict[str, Any]:
    """The body that would leave a stored play as it is, but for what is given."""
    return {
        "version": play["version"],
        "game_id": play["game_id"],
        "place_id": play["place_id"],
        "played_on": play["played_on"],
        "duration_minutes": play["duration_minutes"],
        "comments": play["comments"],
        "winner_note": play["winner_note"],
        "ignored": play["ignored"],
        "expansions": [item["game_id"] for item in play["expansions"]],
        "players": [
            {
                "seat_id": seat["id"],
                **{
                    name: seat[name]
                    for name in (
                        "player_id",
                        "score_text",
                        "winner",
                        "team",
                        "role",
                        "start_player",
                        "new_to_game",
                    )
                },
            }
            for seat in play["players"]
        ],
    } | over
