"""Invented BG Stats exports. Nothing here comes from a real one.

``everything()`` holds these cases. The play for case ``n`` is ``uid("play", n)``; a case that
needs a second play has ``uid("play", 100 + n)``.

 1. A score written as a sum, ``23+24-8``
 2. A score ending in ``+``
 3. An empty score, and one that is ``null``
 4. A shared win
 5. A game where the lowest score wins
 6. A co-operative loss
 7. An ignored play
 8. Teams
 9. Two nameless players in one play, with the same ``playerRefId``
10. A game listed as its own expansion
11. ``scoresheet: "null"``
12. A sheet whose keys match nobody
13. A duration of 18,000 minutes (300 hours)
14. A recorded winner who does not have the best score
15. A filled sheet that adds up, with a negative line, a tick, a choice and a repeated round
16. ``scoresheet`` absent, and ``""``
17. Two plays on one day at 10:00, entered in the opposite order to the file
18. A likely duplicate pair
19. A digital play; a play with ``bggId: 0``; an expansion used
20. An unknown ``playerRefId`` and ``locationRefId``; tags, a group, a challenge and
    ``deletedObjects``
"""

import copy
import json
from typing import Any

Json = dict[str, Any]

STAMP = "2021-01-01 12:00:00"
EMAIL = "person@example.test"
NAMELESS = 4
_KINDS = {"game": "a", "player": "b", "place": "c", "play": "d", "tag": "e", "other": "f"}


def uid(kind: str, number: int) -> str:
    letter = _KINDS[kind]
    return f"{letter * 8}-0000-4000-8000-{number:012d}"


def game(number: int, name: str | None = None, **over: Any) -> Json:
    return {
        "id": number,
        "uuid": uid("game", number),
        "name": name or f"Example Game {number}",
        "bggId": 100 + number,
        "bggName": name or f"Example Game {number}",
        "bggYear": 2000 + number,
        "cooperative": False,
        "highestWins": True,
        "noPoints": False,
        "usesTeams": False,
        "isBaseGame": 1,
        "isExpansion": 0,
        "minPlayerCount": 2,
        "maxPlayerCount": 4,
        "minPlayTime": 20,
        "maxPlayTime": 40,
        "copies": [],
        "modificationDate": STAMP,
    } | over


def player(number: int, name: str, **over: Any) -> Json:
    return {
        "id": number,
        "uuid": uid("player", number),
        "name": name,
        "isAnonymous": False,
        "modificationDate": STAMP,
    } | over


def place(number: int, name: str, **over: Any) -> Json:
    return {
        "id": number,
        "uuid": uid("place", number),
        "name": name,
        "modificationDate": STAMP,
    } | over


def score(player_id: int, text: str | None = "", winner: bool = False, **over: Any) -> Json:
    return {
        "playerRefId": player_id,
        "score": text,
        "winner": winner,
        "newPlayer": False,
        "startPlayer": False,
        "rank": 0,
        "seatOrder": 0,
    } | over


def play(number: int, game_id: int, day: str, players: list[Json], **over: Any) -> Json:
    return {
        "uuid": uid("play", number),
        "gameRefId": game_id,
        "locationRefId": 1,
        "playDate": f"{day} 19:00:00",
        "entryDate": f"{day} 20:00:00",
        "modificationDate": STAMP,
        "durationMin": 45,
        "rounds": 0,
        "ignored": False,
        "manualWinner": False,
        "usesTeams": False,
        "scoringSetting": 0,
        "bggId": 1000 + number,
        "expansionPlays": [],
        "playerScores": players,
    } | over


def row(label: str, template: int, scores: dict[str, str] | None = None, **over: Any) -> Json:
    return {
        "templateId": template,
        "label": label,
        "repetition": 0,
        "repeatable": False,
        "negative": False,
        "isExtra": False,
        "scores": scores or {},
    } | over


def section(template: int, rows: list[Json], **over: Any) -> Json:
    return {
        "templateId": template,
        "maxRepeat": -1,
        "repetition": 0,
        "hasSubTotal": False,
        "hideSingleGroupLabel": False,
        "isExtra": False,
        "rows": rows,
    } | over


def sheet(
    groups: list[Json] | None = None, rounds: list[Json] | None = None, lang: str = "en"
) -> str:
    body: Json = {"bggId": 101, "version": 1, "langCode": lang, "scoreType": "bestTotalWins"}
    if groups is not None:
        body["groups"] = groups
    if rounds is not None:
        body["rounds"] = rounds
    return json.dumps(body)


def meta(**values: Any) -> str:
    return json.dumps(values)


def export(
    *,
    games: list[Json] | None = None,
    players: list[Json] | None = None,
    places: list[Json] | None = None,
    plays: list[Json] | None = None,
    **over: Any,
) -> Json:
    return {
        "tags": [],
        "groups": [],
        "players": players or [],
        "locations": places or [],
        "games": games or [],
        "plays": plays or [],
        "challenges": [],
        "deletedObjects": [],
        "userInfo": {
            "meRefId": 1,
            "cloudEmail": EMAIL,
            "bggUsername": "example_user",
            "exportDate": "2027-01-01 09:00:00",
            "appVersion": "v6.21.1 (6210101)",
        },
    } | over


def _filled_sheet() -> str:
    """Case 15. Player one: 15 - 4 + 3 + 6 + 7 = 27. Player two: 20 - 2 + 2 + 1 + 2 = 23."""
    one, two = uid("player", 1), uid("player", 2)
    lines = [
        row("Line One", 11, {one: "10+5", two: "20"}),
        row("Line Two", 12, {one: "4", two: "-2"}, negative=True),
        row("Line Three", 13, {one: "3"}, type="checkbox", value="3"),
        row("Line Four", 14, {two: "2"}, type="radio", value="2"),
    ]
    rounds = [
        section(21, [row("Round One", 22, {one: "6", two: "1"})], repetition=0),
        section(21, [row("Round One", 22, {one: "7", two: "2"})], repetition=1),
    ]
    return sheet([section(10, lines)], rounds)


def everything() -> Json:
    games = [
        game(1),
        game(2, highestWins=False),
        game(3, cooperative=True, noPoints=True),
        game(4, usesTeams=True),
        game(5, "Example Expansion", isBaseGame=0, isExpansion=1),
        game(6, isExpansion=1),
    ]
    players = [
        player(1, "Player One"),
        player(2, "Player Two"),
        player(3, "Player Three"),
        player(NAMELESS, "Anonymous player", isAnonymous=True),
        player(5, "Player Four"),
    ]
    places = [place(1, "Place One"), place(2, "Place Two")]

    def two(first: str | None = "10", second: str | None = "8") -> list[Json]:
        return [score(1, first, True), score(2, second)]

    def on(number: int, game_id: int = 1, entries: list[Json] | None = None, **over: Any) -> Json:
        return play(number, game_id, f"2020-01-{number % 100:02d}", entries or two(), **over)

    plays = [
        on(1, entries=two("23+24-8", "20")),
        on(2, entries=two("7+7+5+6+", "9")),
        on(3, entries=[score(1, "", True), score(2, None)]),
        on(4, entries=[score(1, "10", True), score(2, "10", True)]),
        on(5, 2, [score(1, "5", True), score(2, "12")]),
        on(6, 3, [score(1), score(2)], scoringSetting=6, manualWinner=True),
        on(7, ignored=True),
        on(
            8,
            4,
            [
                score(1, "30", True, team="Red", teamRole="Captain", role="Scout"),
                score(2, "20", team="Blue"),
                score(3, "", True, team="Red"),
                score(5, "", team="Blue", startPosition="North", seatOrder=4),
            ],
            usesTeams=True,
        ),
        on(
            9,
            entries=[
                score(1, "9", True),
                score(NAMELESS, "7", anonymousName="Visitor A"),
                score(NAMELESS, "6", anonymousName="Visitor B"),
            ],
        ),
        on(10, 6, expansionPlays=[{"gameRefId": 6, "bggId": 0}]),
        on(11, scoresheet="null"),
        on(
            12,
            entries=two("11", "4"),
            scoresheet=sheet(
                [section(30, [row("Line One", 31, {uid("other", 1): "11", uid("other", 2): "4"})])]
            ),
        ),
        on(13, durationMin=18_000),
        on(14, entries=[score(1, "3", True), score(2, "30")], manualWinner=True),
        on(
            15,
            entries=[
                score(1, "27", True, metaData=meta(scoreUuid=uid("player", 1))),
                score(2, "23", metaData=""),
            ],
            scoresheet=_filled_sheet(),
            scoringSetting=1,
        ),
        on(16),
        on(116, scoresheet="", entries=two("12", "2")),
        # 17: the file holds the later entry first.
        play(
            17,
            1,
            "2020-01-17",
            two("41", "40"),
            playDate="2020-01-17 10:00:00",
            entryDate="2020-01-17 22:00:00",
        ),
        play(
            117,
            1,
            "2020-01-17",
            two("51", "50"),
            playDate="2020-01-17 10:00:00",
            entryDate="2020-01-17 21:00:00",
        ),
        on(18, entries=two("33", "31")),
        on(118, entries=two("33", "31")),
        on(
            19,
            tags=[{"tagRefId": 1, "metaData": meta(date="2020-01-19")}],
            metaData=meta(isOnlinePlay=1),
        ),
        on(119, entries=two("14", "13"), bggId=0, expansionPlays=[{"gameRefId": 5, "bggId": 77}]),
        on(20, entries=[score(1, "2", True), score(99, "1")], locationRefId=99),
    ]
    return export(
        games=games,
        players=players,
        places=places,
        plays=plays,
        tags=[
            {"id": 1, "uuid": uid("tag", 1), "name": "default_play_tag_digital", "type": "Play"},
            {"id": 2, "uuid": uid("tag", 2), "name": "Example Tag", "type": "Personal"},
        ],
        groups=[{"id": 1, "uuid": uid("other", 10), "name": "Example Group"}],
        challenges=[{"id": 1, "uuid": uid("other", 11), "name": "Example Challenge"}],
        deletedObjects=[
            {"uuid": uid("play", 1), "objectType": "Play"},
            {"uuid": uid("game", 1), "objectType": "Game"},
            {"uuid": uid("player", 50), "objectType": "Player"},
            {"uuid": uid("tag", 50), "objectType": "Tag"},
        ],
    )


def _renumbered(data: Json) -> None:
    """Give every object and reference another ``id``, and every uuid capital letters."""
    for name in ("games", "players", "locations", "tags", "groups", "challenges"):
        for item in data[name]:
            item["id"] += 500
    for item in data["plays"]:
        item["gameRefId"] += 500
        item["locationRefId"] += 500
        for entry in item["playerScores"]:
            entry["playerRefId"] += 500
        for used in item["expansionPlays"]:
            used["gameRefId"] += 500
        for tag in item.get("tags", []):
            tag["tagRefId"] += 500
    data["userInfo"]["meRefId"] += 500
    for name in ("games", "players", "locations", "tags", "plays", "deletedObjects"):
        for item in data[name]:
            item["uuid"] = item["uuid"].upper()
            item["modificationDate"] = "2022-02-02 02:02:02"


def later() -> Json:
    """``everything()`` as a later export.

    One more play (``uid("play", 200)``) with one more player (``uid("player", 6)``), the comment
    of case 1 changed, and the play of case 14 no longer there.
    """
    data = copy.deepcopy(everything())
    data["players"].append(player(6, "Player Five"))
    data["plays"] = [item for item in data["plays"] if item["uuid"] != uid("play", 14)]
    data["plays"][0]["comments"] = "A comment added later"
    data["plays"].append(play(200, 1, "2020-03-01", [score(1, "7", True), score(6, "3")]))
    _renumbered(data)
    return data


def large() -> Json:
    """Enough plays that the text of the file is over 1 MiB."""
    plays = [
        play(
            1000 + number,
            1,
            f"{2000 + number // 300}-{number % 12 + 1:02d}-{number % 28 + 1:02d}",
            [score(1, str(number), True), score(2, str(number - 1))],
            comments="An invented comment. " * 20,
        )
        for number in range(1500)
    ]
    return export(
        games=[game(1)],
        players=[player(1, "Player One"), player(2, "Player Two")],
        places=[place(1, "Place One")],
        plays=plays,
    )


def text_of(data: Json) -> str:
    return json.dumps(data, ensure_ascii=False)


BGG_EXPANSION = 702
SHEET_LANGUAGE = "de"


def _line(label: str, template: int, scores: dict[str, str] | None = None, **over: Any) -> Json:
    return row(label, template, scores, **({f"label-{SHEET_LANGUAGE}": f"{label} (de)"} | over))


def _full_filled(with_expansion: bool) -> str:
    """One invented sheet with every feature of a layout. The group is section 0, the round
    section 1, used three times with the third left empty. "Line Three" is there twice, the
    second left empty.
    """
    one, two, three = (uid("player", number) for number in (1, 2, 3))
    nobody = uid("other", 5)

    def filled(**values: str) -> dict[str, str]:
        keys = {"one": one, "two": two, "three": three if with_expansion else nobody}
        return {keys[name]: value for name, value in values.items()}

    lines = [
        _line(
            "Line One",
            41,
            filled(one="10+5", two="20", three="0"),
            color="#1b7f4d",
            textColor="#ffffff",
        ),
        _line("Line Two", 42, filled(one="4", two="-2"), negative=True, color="aa3311"),
        _line("Line Three", 43, filled(one="1"), repeatable=True, color="#12345"),
        _line("Line Three", 43, repeatable=True, repetition=1, color="#12345"),
        _line("Line Extra", 44, filled(two="1"), isExtra=True),
        _line(
            "Line Expansion",
            45,
            filled(one="2") if with_expansion else {},
            showWithExpansions=[BGG_EXPANSION],
        ),
        _line("Line Crowd", 46, filled(one="1") if with_expansion else {}, minPlayerCount=3),
        _line("Line Pair", 47, {} if with_expansion else filled(one="1"), maxPlayerCount=2),
        _line("Line Tick", 48, filled(one="3", two="3"), type="checkbox", value="3"),
        _line("Line Choice", 49, filled(two="5"), type="radio", value="5"),
    ]

    def round_(number: int, scores: dict[str, str]) -> Json:
        line = _line("{row}.", 52, scores, repetition=number)
        return section(51, [line], repetition=number, isExtra=True, hasSubTotal=True)

    rounds = [
        round_(0, filled(one="6", two="1")),
        round_(1, filled(one="7", two="2")),
        round_(2, {}),
    ]
    group = section(40, lines, label="Group", hasSubTotal=True)
    return sheet([group], rounds, lang=SHEET_LANGUAGE)


def full_sheet() -> Json:
    """Two filled plays of one game with a sheet that has every layout feature.

    Play 301 has the expansion and three people: 15 - 4 + 1 + 2 + 1 + 3 + 6 + 7 = 31 for the
    first, 20 - 2 + 1 + 3 + 5 + 1 + 2 = 30 for the second, 0 for the third. Play 302 has no
    expansion and two people: 29 and 30.
    """
    games = [
        game(71, "Sheet Game"),
        game(72, "Sheet Expansion", isBaseGame=0, isExpansion=1, bggId=BGG_EXPANSION),
    ]
    players = [
        player(n, name) for n, name in enumerate(("Player One", "Player Two", "Player Three"), 1)
    ]
    plays = [
        play(
            301,
            71,
            "2020-04-01",
            [score(1, "31", True), score(2, "30"), score(3, "0")],
            expansionPlays=[{"gameRefId": 72, "bggId": 0}],
            scoresheet=_full_filled(True),
        ),
        play(
            302,
            71,
            "2020-04-02",
            [score(1, "29"), score(2, "30", True)],
            scoresheet=_full_filled(False),
        ),
    ]
    return export(games=games, players=players, places=[place(1, "Place One")], plays=plays)
