"""Recording plays on an invented sheet, for the tests."""

from typing import Any

from fastapi.testclient import TestClient

from tests.sheet_layouts import layout, line, part

Json = dict[str, Any]


class Table:
    """A game with a sheet, and two people."""

    def __init__(self, client: TestClient) -> None:
        self.client = client
        self.game = self._add("games", "Example Game")
        self.players = [self._add("players", name) for name in ("Player One", "Player Two")]
        sheet = layout(
            part([line("A"), line("Minus", negative=True), line("B", repeatable=True)]),
            part([line("{row}.")], "round"),
        )
        made = client.post(
            "/api/v1/sheets", json={"game_id": self.game, "name": "Sheet", "layout": sheet}
        )
        assert made.status_code == 201, made.text
        self.sheet: Json = made.json()["sheet"]
        self.version: str = self.sheet["versions"][0]["id"]

    def _add(self, kind: str, name: str) -> str:
        made = self.client.post(f"/api/v1/{kind}", json={"name": name})
        assert made.status_code == 201, made.text
        found: str = made.json()["id"]
        return found

    def body(self, *cells: dict[str, str] | None, **over: Any) -> Json:
        seats = [
            {"player_id": player} | ({} if mine is None else {"cells": mine})
            for player, mine in zip(self.players, cells or (None, None), strict=True)
        ]
        return {
            "game_id": self.game,
            "played_on": "2026-01-01",
            "sheet_version_id": self.version,
            "players": seats,
        } | over

    def record(self, *cells: dict[str, str] | None, **over: Any) -> Json:
        response = self.client.post("/api/v1/plays", json=self.body(*cells, **over))
        assert response.status_code == 201, response.text
        play: Json = response.json()["play"]
        return play


def cells_of(play: Json, seat: int) -> dict[str, str]:
    seat_id = play["players"][seat]["id"]
    return {c["cell"]: c["value_text"] for c in play["cells"] if c["play_player_id"] == seat_id}


def scores_of(play: Json) -> list[tuple[str | None, float | None]]:
    return [(seat["score_text"], seat["score_total"]) for seat in play["players"]]
