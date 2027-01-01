"""Read a BG Stats export. No database: the result says what the file holds.

A file's ``id`` numbers are valid inside that file only, so every reference is turned into a
uuid here, in lower case, and nothing later sees an ``id``. Anything missing or wrong becomes
an ``Odd`` finding; ``userInfo`` is read for its two plain facts and dropped.
"""

import hashlib
import json
import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

from tiebreaker import scores
from tiebreaker.security.body import parse_text, usable

Raw = Mapping[str, Any]

# Beyond this a number cannot be told from its neighbour in every program that reads it.
_MAX_NUMBER = 2**53
_DATE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}(?: [0-9]{2}:[0-9]{2}:[0-9]{2})?")
_DIGITAL_TAGS = frozenset({"default_play_tag_digital", "digital"})
# Changed when a later version imports more, so that old digests can be told apart. Plays are
# compared in the second form; links written before it are still compared in the first.
DIGEST_FORMAT = "1:"
PLAY_DIGEST_FORMAT = "2:"


class BadExport(ValueError):
    """The file cannot be imported at all. The code says why, and holds nothing from the file."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class Odd:
    """Something in the file that the person should know about."""

    code: str
    kind: str  # "game", "player", "place" or "play"
    uuid: str | None
    detail: str | None = None  # a field name, never a value


def content_digest(content: Mapping[str, Any], form: str = DIGEST_FORMAT) -> str:
    """One text for the imported fields of an object, to see whether a later file changed it."""
    text = json.dumps(content, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return form + hashlib.sha256(text.encode()).hexdigest()


@dataclass(frozen=True)
class Game:
    uuid: str
    name: str
    bgg_id: int | None = None
    bgg_name: str | None = None
    bgg_year: int | None = None
    cooperative: bool = False
    highest_wins: bool = True
    no_points: bool = False
    uses_teams: bool = False
    is_base_game: bool = True
    is_expansion: bool = False
    min_players: int | None = None
    max_players: int | None = None
    min_minutes: int | None = None
    max_minutes: int | None = None
    owned: bool = False  # a copy owned now; only the check script asks, and it is never stored

    def content(self) -> dict[str, Any]:
        return {name: value for name, value in vars(self).items() if name not in ("uuid", "owned")}


@dataclass(frozen=True)
class Player:
    uuid: str
    name: str
    is_anonymous: bool = False

    def content(self) -> dict[str, Any]:
        return {"name": self.name, "is_anonymous": self.is_anonymous}


@dataclass(frozen=True)
class Place:
    uuid: str
    name: str

    def content(self) -> dict[str, Any]:
        return {"name": self.name}


@dataclass(frozen=True)
class Entry:
    """One seat of a play."""

    player: str | None
    name_on_play: str | None
    score: scores.Score
    winner: bool
    rank: int | None
    new_to_game: bool
    start_player: bool
    seat_order: int | None
    start_position: str | None
    role: str | None
    team: str | None
    team_role: str | None
    score_uuid: str | None  # what a score sheet calls this seat

    def content(self) -> dict[str, Any]:
        fields = {name: value for name, value in vars(self).items() if name != "score"}
        return fields | {"score_text": self.score.text}


@dataclass(frozen=True)
class Play:
    uuid: str
    game: str
    place: str | None
    played_on: str
    played_at: str | None
    entered_at: str | None
    duration_minutes: int | None
    rounds: int | None
    board: str | None
    comments: str | None
    ignored: bool
    manual_winner: bool
    uses_teams: bool
    online: bool
    scoring_setting: int | None
    bgg_play_id: int | None
    entries: tuple[Entry, ...]
    expansions: tuple[tuple[str, int | None], ...]  # (game, BoardGameGeek play id)
    sheet: str | None  # the score sheet's own JSON text
    original: str = field(repr=False)  # the whole object, as the file had it

    def content(self) -> dict[str, Any]:
        fields = {
            name: value
            for name, value in vars(self).items()
            if name not in ("uuid", "entries", "original")
        }
        return fields | {"players": [entry.content() for entry in self.entries]}


@dataclass(frozen=True)
class Export:
    app_version: str | None
    exported_at: str | None
    me: str | None  # the player who made the export
    games: tuple[Game, ...]
    players: tuple[Player, ...]
    places: tuple[Place, ...]
    plays: tuple[Play, ...]
    odd: tuple[Odd, ...]
    left_out: Mapping[str, int]  # tags, groups, challenges
    deleted_objects: tuple[tuple[str, str], ...]  # (type, uuid)
    text_digest: str  # of the whole file

    def unusable(self) -> dict[str, int]:
        """How many objects of each kind cannot be imported."""
        counts = dict.fromkeys(("game", "player", "place", "play"), 0)
        for odd in self.odd:
            if odd.code in ("no_uuid", "no_date", "no_game"):
                counts[odd.kind] += 1
        return counts


class _Reader:
    """Typed access to one object. A wrong value counts as absent and is reported."""

    def __init__(self, raw: Raw, kind: str, uuid: str | None, odd: list[Odd]) -> None:
        self.raw = raw
        self.kind = kind
        self.uuid = uuid
        self.odd = odd

    def report(self, code: str, detail: str | None = None) -> None:
        self.odd.append(Odd(code, self.kind, self.uuid, detail))

    def text(self, key: str) -> str | None:
        value = self.raw.get(key)
        # A score written as a number is not lost.
        if isinstance(value, int | float) and not isinstance(value, bool):
            if abs(value) <= _MAX_NUMBER:
                value = str(value)
        if value is None:
            return None
        if not isinstance(value, str):
            self.report("bad_value", key)
            return None
        return value if value.strip() else None

    def number(self, key: str) -> int | None:
        value = self.raw.get(key)
        if value is None:
            return None
        if (
            isinstance(value, bool)
            or not isinstance(value, int | float)
            or abs(value) > _MAX_NUMBER
            or value != int(value)
        ):
            self.report("bad_value", key)
            return None
        return int(value)

    def positive(self, key: str) -> int | None:
        """A number where 0 means that there is none, and nothing is below it."""
        value = self.number(key)
        if value is None or value == 0:
            return None
        if value < 0:
            self.report("bad_value", key)
            return None
        return value

    def bgg_id(self, key: str) -> int | None:
        value = self.number(key)
        return value if value is not None and value > 0 else None

    def flag(self, key: str, default: bool = False) -> bool:
        value = self.raw.get(key)
        if value is None:
            return default
        if isinstance(value, bool) or value in (0, 1):
            return bool(value)
        self.report("bad_value", key)
        return default

    def date(self, key: str) -> str | None:
        text = self.text(key)
        if text is None:
            return None
        if _DATE.fullmatch(text):
            layout = "%Y-%m-%d %H:%M:%S" if " " in text else "%Y-%m-%d"
            try:
                datetime.strptime(text, layout)  # noqa: DTZ007 - a day and time with no zone
                return text
            except ValueError:
                pass
        self.report("bad_value", key)
        return None

    def items(self, key: str) -> list[Raw]:
        value = self.raw.get(key)
        if value is None:
            return []
        if not isinstance(value, list):
            self.report("bad_value", key)
            return []
        if not all(isinstance(item, dict) for item in value):
            self.report("bad_value", key)
        return [item for item in value if isinstance(item, dict)]


def _inner(value: object) -> dict[str, Any]:
    """A JSON object held in a string, or nothing."""
    if not isinstance(value, str) or not value:
        return {}
    try:
        parsed = parse_text(value)
    except (ValueError, RecursionError):
        return {}
    return parsed if isinstance(parsed, dict) and usable(parsed) else {}


def _uuid(raw: Raw) -> str | None:
    value = raw.get("uuid")
    return value.strip().lower() if isinstance(value, str) and value.strip() else None


def _objects(data: Raw, name: str, *, required: bool = False) -> list[Raw]:
    value = data.get(name)
    if value is None and not required:
        return []
    if not isinstance(value, list) or not all(isinstance(item, dict) for item in value):
        raise BadExport("not_bgstats")
    return value


def _refuse_repeats(items: list[Raw]) -> None:
    uuids = [uuid for item in items if (uuid := _uuid(item)) is not None]
    if len(uuids) != len(set(uuids)):
        raise BadExport("repeated_uuid")
    ids = [item["id"] for item in items if isinstance(item.get("id"), int)]
    if len(ids) != len(set(ids)):
        raise BadExport("repeated_id")


def _by_id(items: list[Raw]) -> dict[int, str]:
    """From this file's numbers to uuids."""
    return {
        item["id"]: uuid
        for item in items
        if isinstance(item.get("id"), int) and (uuid := _uuid(item)) is not None
    }


def _find(references: Mapping[int, str], value: object) -> str | None:
    return references.get(value) if isinstance(value, int) else None


def _game(uuid: str, read: _Reader) -> Game:
    name = read.text("name")
    if name is None:
        read.report("bad_value", "name")
    return Game(
        uuid=uuid,
        name=name or "",
        bgg_id=read.bgg_id("bggId"),
        bgg_name=read.text("bggName"),
        bgg_year=read.number("bggYear"),
        cooperative=read.flag("cooperative"),
        highest_wins=read.flag("highestWins", default=True),
        no_points=read.flag("noPoints"),
        uses_teams=read.flag("usesTeams"),
        is_base_game=read.flag("isBaseGame", default=True),
        is_expansion=read.flag("isExpansion"),
        min_players=read.positive("minPlayerCount"),
        max_players=read.positive("maxPlayerCount"),
        min_minutes=read.positive("minPlayTime"),
        max_minutes=read.positive("maxPlayTime"),
        owned=any(copy.get("statusOwned") in (True, 1) for copy in read.items("copies")),
    )


def _name(read: _Reader) -> str:
    name = read.text("name")
    if name is None:
        read.report("bad_value", "name")
    return name or ""


def _entry(read: _Reader, players: Mapping[int, str]) -> Entry:
    player = _find(players, read.raw.get("playerRefId"))
    if player is None:
        read.report("unknown_player")
    score = scores.parse(read.text("score"))
    if score.text is not None and score.total is None:
        read.report("bad_score")
    score_uuid = _inner(read.raw.get("metaData")).get("scoreUuid")
    return Entry(
        player=player,
        name_on_play=read.text("anonymousName"),
        score=score,
        winner=read.flag("winner"),
        rank=read.positive("rank"),
        new_to_game=read.flag("newPlayer"),
        start_player=read.flag("startPlayer"),
        seat_order=read.number("seatOrder"),
        start_position=read.text("startPosition"),
        role=read.text("role"),
        team=read.text("team"),
        team_role=read.text("teamRole"),
        score_uuid=score_uuid.lower() if isinstance(score_uuid, str) and score_uuid else None,
    )


def _play(
    uuid: str,
    read: _Reader,
    games: Mapping[int, str],
    players: Mapping[int, str],
    places: Mapping[int, str],
    digital_tags: frozenset[int],
) -> Play | None:
    played_at = read.date("playDate")
    if played_at is None:
        read.report("no_date")
        return None
    game = _find(games, read.raw.get("gameRefId"))
    if game is None:
        read.report("no_game")
        return None
    place_ref = read.raw.get("locationRefId")
    place = _find(places, place_ref)
    if place is None and place_ref not in (None, 0):
        read.report("unknown_place")

    expansions: dict[str, int | None] = {}
    for item in read.items("expansionPlays"):
        expansion = _find(games, item.get("gameRefId"))
        if expansion is None:
            read.report("unknown_expansion")
        elif expansion == game:
            read.report("own_expansion")
        elif expansion in expansions:
            read.report("repeated_expansion")
        else:
            expansions[expansion] = _Reader(item, "play", uuid, read.odd).bgg_id("bggId")

    sheet = read.raw.get("scoresheet")
    if sheet is not None and not isinstance(sheet, str):
        read.report("bad_sheet")
        sheet = None
    # The tags are read whatever else says it was online, so that a bad one is reported.
    tagged = False
    for tag in read.items("tags"):
        ref = tag.get("tagRefId")
        if ref is None:
            continue
        if isinstance(ref, int) and not isinstance(ref, bool):
            tagged = tagged or ref in digital_tags
        else:
            read.report("bad_value", "tagRefId")
    online = tagged or _inner(read.raw.get("metaData")).get("isOnlinePlay") == 1
    return Play(
        uuid=uuid,
        game=game,
        place=place,
        played_on=played_at[:10],
        played_at=played_at,
        entered_at=read.date("entryDate"),
        duration_minutes=read.positive("durationMin"),
        rounds=read.number("rounds"),
        board=read.text("board"),
        comments=read.text("comments"),
        ignored=read.flag("ignored"),
        manual_winner=read.flag("manualWinner"),
        uses_teams=read.flag("usesTeams"),
        online=online,
        scoring_setting=read.number("scoringSetting"),
        bgg_play_id=read.bgg_id("bggId"),
        entries=tuple(
            _entry(_Reader(item, "play", uuid, read.odd), players)
            for item in read.items("playerScores")
        ),
        expansions=tuple(expansions.items()),
        sheet=sheet,
        original=json.dumps(read.raw, ensure_ascii=False),
    )


def read(text: str) -> Export:
    """What the file holds, or ``BadExport``."""
    try:
        data = parse_text(text)
    except (ValueError, RecursionError):
        raise BadExport("not_bgstats") from None
    if not isinstance(data, dict) or not usable(data):
        raise BadExport("not_bgstats")
    raw_games = _objects(data, "games", required=True)
    raw_plays = _objects(data, "plays", required=True)
    raw_players = _objects(data, "players")
    raw_places = _objects(data, "locations")
    tags = _objects(data, "tags")
    for items in (raw_games, raw_players, raw_places, raw_plays, tags):
        _refuse_repeats(items)

    odd: list[Odd] = []

    def identified(items: list[Raw], kind: str) -> list[tuple[str, _Reader]]:
        found = []
        for item in items:
            uuid = _uuid(item)
            if uuid is None:
                odd.append(Odd("no_uuid", kind, None))
            else:
                found.append((uuid, _Reader(item, kind, uuid, odd)))
        return found

    games = tuple(_game(uuid, reader) for uuid, reader in identified(raw_games, "game"))
    players = tuple(
        Player(uuid, _name(reader), reader.flag("isAnonymous"))
        for uuid, reader in identified(raw_players, "player")
    )
    places = tuple(Place(uuid, _name(reader)) for uuid, reader in identified(raw_places, "place"))
    digital = [
        tag
        for tag in tags
        if tag.get("type") == "Play" and str(tag.get("name", "")).lower() in _DIGITAL_TAGS
    ]
    digital_ids = frozenset(tag["id"] for tag in digital if isinstance(tag.get("id"), int))
    refs = (_by_id(raw_games), _by_id(raw_players), _by_id(raw_places))
    plays = tuple(
        play
        for uuid, reader in identified(raw_plays, "play")
        if (play := _play(uuid, reader, *refs, digital_ids)) is not None
    )

    info = data.get("userInfo")
    info = info if isinstance(info, dict) else {}
    about = _Reader(info, "play", None, [])
    return Export(
        text_digest=hashlib.sha256(text.encode()).hexdigest(),
        app_version=about.text("appVersion"),
        exported_at=about.date("exportDate"),
        me=_find(refs[1], info.get("meRefId")),
        games=games,
        players=players,
        places=places,
        plays=plays,
        odd=tuple(odd),
        left_out={
            "tags": len(tags) - len(digital),
            "groups": len(_objects(data, "groups")),
            "challenges": len(_objects(data, "challenges")),
        },
        deleted_objects=tuple(
            (str(item.get("objectType")), uuid)
            for item in _objects(data, "deletedObjects")
            if (uuid := _uuid(item)) is not None
        ),
    )
