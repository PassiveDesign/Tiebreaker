import json
from dataclasses import replace
from typing import Any

import pytest

from tests import exports
from tests.exports import uid
from tiebreaker.bgstats.read import BadExport, Export, Play, content_digest, read


def loaded(data: exports.Json | None = None) -> Export:
    return read(exports.text_of(data or exports.everything()))


def play_of(export: Export, case: int) -> Play:
    [found] = [play for play in export.plays if play.uuid == uid("play", case)]
    return found


def codes(export: Export, case: int) -> list[str]:
    return sorted(odd.code for odd in export.odd if odd.uuid == uid("play", case))


def one_play(**over: Any) -> exports.Json:
    return exports.export(
        games=[exports.game(1)],
        players=[exports.player(1, "Player One")],
        places=[exports.place(1, "Place One")],
        plays=[exports.play(1, 1, "2020-01-01", [exports.score(1, "5")], **over)],
    )


def test_everything_is_read_with_references_as_uuids() -> None:
    export = loaded()
    assert (len(export.games), len(export.players), len(export.places)) == (6, 5, 2)
    assert len(export.plays) == len(exports.everything()["plays"])
    assert export.me == uid("player", 1)
    assert export.app_version == "v6.21.1 (6210101)"
    first = play_of(export, 1)
    assert (first.game, first.place) == (uid("game", 1), uid("place", 1))
    assert first.entries[0].player == uid("player", 1)
    assert (first.played_on, first.played_at) == ("2020-01-01", "2020-01-01 19:00:00")
    assert export.left_out == {"tags": 1, "groups": 1, "challenges": 1}
    assert [kind for kind, _ in export.deleted_objects] == ["Play", "Game", "Player", "Tag"]
    assert export.unusable() == {"game": 0, "player": 0, "place": 0, "play": 0}


def test_scores() -> None:
    export = loaded()
    assert play_of(export, 1).entries[0].score.total == 39
    assert play_of(export, 2).entries[0].score.open_ended
    assert [entry.score.text for entry in play_of(export, 3).entries] == [None, None]


def test_marks_and_flags() -> None:
    export = loaded()
    assert [entry.winner for entry in play_of(export, 4).entries] == [True, True]
    assert play_of(export, 7).ignored
    teams = play_of(export, 8)
    assert teams.uses_teams
    assert [entry.team for entry in teams.entries] == ["Red", "Blue", "Red", "Blue"]
    assert (teams.entries[0].role, teams.entries[0].team_role) == ("Scout", "Captain")
    assert (teams.entries[3].start_position, teams.entries[3].seat_order) == ("North", 4)
    games = {game.uuid: game for game in export.games}
    assert not games[uid("game", 2)].highest_wins
    assert games[uid("game", 3)].cooperative
    assert (games[uid("game", 5)].is_base_game, games[uid("game", 5)].is_expansion) == (False, True)
    assert (games[uid("game", 1)].min_players, games[uid("game", 1)].max_minutes) == (2, 40)


def test_two_nameless_players_are_two_seats() -> None:
    entries = play_of(loaded(), 9).entries
    assert [entry.player for entry in entries[1:]] == [uid("player", exports.NAMELESS)] * 2
    assert [entry.name_on_play for entry in entries[1:]] == ["Visitor A", "Visitor B"]


def test_expansions() -> None:
    export = loaded()
    assert play_of(export, 10).expansions == ()
    assert codes(export, 10) == ["own_expansion"]
    assert play_of(export, 119).expansions == ((uid("game", 5), 77),)
    twice = one_play(expansionPlays=[{"gameRefId": 2}, {"gameRefId": 2}, {"gameRefId": 9}])
    twice["games"].append(exports.game(2))
    export = loaded(twice)
    assert export.plays[0].expansions == ((uid("game", 2), None),)
    assert codes(export, 1) == ["repeated_expansion", "unknown_expansion"]


def test_durations_online_and_boardgamegeek_ids() -> None:
    export = loaded()
    assert play_of(export, 13).duration_minutes == 18_000
    assert play_of(export, 19).online and not play_of(export, 1).online
    assert play_of(export, 119).bgg_play_id is None
    assert play_of(export, 1).bgg_play_id == 1001


@pytest.mark.parametrize(
    "over",
    [
        {"metaData": json.dumps({"isOnlinePlay": 1})},
        {"tags": [{"tagRefId": 1}]},
    ],
)
def test_each_sign_of_a_digital_play(over: dict[str, Any]) -> None:
    data = one_play(**over)
    data["tags"] = [{"id": 1, "uuid": uid("tag", 1), "name": "Digital", "type": "Play"}]
    assert loaded(data).plays[0].online


def test_unknown_references_keep_the_seat() -> None:
    export = loaded()
    play = play_of(export, 20)
    assert (play.place, [entry.player for entry in play.entries]) == (
        None,
        [uid("player", 1), None],
    )
    assert codes(export, 20) == ["unknown_place", "unknown_player"]


def test_upper_case_uuids_are_the_same_objects() -> None:
    first, second = loaded(), loaded(exports.later())
    assert {game.uuid for game in first.games} == {game.uuid for game in second.games}
    assert second.me == first.me
    old, new = play_of(first, 2), play_of(second, 2)
    # Only the moved modificationDate and this file's numbers differ.
    assert content_digest(old.content()) == content_digest(new.content())
    assert content_digest(old.content()).startswith("1:")
    assert content_digest(play_of(first, 1).content()) != content_digest(
        play_of(second, 1).content()
    )


def test_the_digest_sees_every_imported_field() -> None:
    play = play_of(loaded(), 12)
    original = content_digest(play.content())
    assert content_digest(replace(play, original="{}").content()) == original
    for changed in (
        replace(play, sheet=None),
        replace(play, place=None),
        replace(play, entries=play.entries[:1]),
        replace(play, ignored=True),
    ):
        assert content_digest(changed.content()) != original


def test_missing_keys_mean_nothing() -> None:
    data = {
        "games": [{"id": 1, "uuid": "AB", "name": "Example Game"}],
        "players": [{"id": 1, "uuid": "CD", "name": "Player One"}],
        "plays": [
            {
                "uuid": "EF",
                "gameRefId": 1,
                "playDate": "2020-01-01",
                "playerScores": [{"playerRefId": 1}],
            }
        ],
    }
    export = loaded(data)
    [play] = export.plays
    assert (play.place, play.duration_minutes, play.comments, play.sheet) == (None,) * 4
    assert (play.bgg_play_id, play.entered_at, play.scoring_setting) == (None,) * 3
    assert play.entries[0].score.text is None and not play.entries[0].winner
    assert export.odd == ()
    assert export.left_out == {"tags": 0, "groups": 0, "challenges": 0}


def test_zero_and_blank_mean_nothing() -> None:
    data = one_play(durationMin=0, bggId=0, comments="  ", board="")
    data["games"][0]["bggId"] = 0
    data["plays"][0]["playerScores"][0]["rank"] = 0
    export = loaded(data)
    play = export.plays[0]
    assert (play.duration_minutes, play.bgg_play_id, play.comments, play.board) == (None,) * 4
    assert (play.entries[0].rank, export.games[0].bgg_id, export.odd) == (None, None, ())


@pytest.mark.parametrize(
    ("over", "field"),
    [
        ({"durationMin": -5}, "duration_minutes"),
        ({"durationMin": "long"}, "duration_minutes"),
        ({"rounds": 1.5}, "rounds"),
        ({"rounds": 2**60}, "rounds"),
        ({"comments": ["x"]}, "comments"),
        ({"ignored": "no"}, "ignored"),
        ({"entryDate": "2020-13-01 10:00:00"}, "entered_at"),
        ({"entryDate": "2020-1-1"}, "entered_at"),
    ],
)
def test_a_bad_value_is_absent_and_reported(over: dict[str, Any], field: str) -> None:
    export = loaded(one_play(**over))
    assert not getattr(export.plays[0], field)
    assert codes(export, 1) == ["bad_value"]


def test_a_score_written_as_a_number_is_kept() -> None:
    data = one_play()
    data["plays"][0]["playerScores"][0]["score"] = 12
    assert loaded(data).plays[0].entries[0].score.total == 12


def test_a_score_that_is_not_a_sum_is_kept_as_text() -> None:
    data = one_play()
    data["plays"][0]["playerScores"][0]["score"] = "won"
    export = loaded(data)
    score = export.plays[0].entries[0].score
    assert (score.text, score.total) == ("won", None)
    assert codes(export, 1) == ["bad_score"]


@pytest.mark.parametrize(
    ("over", "code"),
    [
        ({"uuid": ""}, "no_uuid"),
        ({"playDate": None}, "no_date"),
        ({"playDate": "yesterday"}, "no_date"),
        ({"gameRefId": 9}, "no_game"),
    ],
)
def test_a_play_that_cannot_be_imported_is_counted(over: dict[str, Any], code: str) -> None:
    export = loaded(one_play(**over))
    assert export.plays == ()
    assert code in [odd.code for odd in export.odd]
    assert export.unusable()["play"] == 1


def test_the_smallest_official_shape() -> None:
    data = one_play()
    for name in ("tags", "groups", "deletedObjects"):
        del data[name]
    data["userInfo"] = {"meRefId": 1}
    export = loaded(data)
    assert (len(export.plays), export.app_version, export.deleted_objects) == (1, None, ())


@pytest.mark.parametrize(
    "text",
    [
        "",
        "not json",
        "[]",
        "{}",
        '{"games": [], "plays": 5}',
        '{"games": [1], "plays": []}',
        '{"games": [], "plays": [], "x": NaN}',
        '{"games": [], "plays": [], "x": "\\ud800"}',
        "[" * 100_000,
    ],
)
def test_another_file_is_refused(text: str) -> None:
    with pytest.raises(BadExport) as caught:
        read(text)
    assert caught.value.code == "not_bgstats"


@pytest.mark.parametrize("name", ["games", "players", "locations", "plays"])
def test_a_repeated_uuid_or_id_is_refused(name: str) -> None:
    data = one_play()
    data["plays"][0]["id"] = 1
    data[name].append(data[name][0] | {"id": 2, "uuid": str(data[name][0]["uuid"]).upper()})
    with pytest.raises(BadExport, match="repeated_uuid"):
        loaded(data)
    data[name][-1] = data[name][0] | {"uuid": uid("other", 5)}
    with pytest.raises(BadExport, match="repeated_id"):
        loaded(data)


def test_deep_nesting_inside_a_string_ends_nothing() -> None:
    deep = "[" * 101 + "]" * 101
    export = loaded(one_play(scoresheet=deep, metaData=deep))
    assert export.plays[0].sheet == deep and not export.plays[0].online


def test_the_address_and_user_name_go_nowhere() -> None:
    text = repr(loaded())
    assert exports.EMAIL not in text and "example_user" not in text


@pytest.mark.parametrize("ref", [[], {}, "1", 1.5, True])
@pytest.mark.parametrize("meta", [None, {"isOnlinePlay": 1}])
def test_a_tag_reference_that_is_no_number(ref: object, meta: dict[str, int] | None) -> None:
    over: dict[str, Any] = {"tags": [{"tagRefId": ref}, {}]}
    if meta:
        over["metaData"] = exports.meta(**meta)
    export = loaded(one_play(**over))
    assert [(odd.code, odd.detail) for odd in export.odd] == [("bad_value", "tagRefId")]
    assert play_of(export, 1).online is bool(meta)


def test_a_good_tag_beside_a_bad_one_still_counts() -> None:
    data = one_play(tags=[{"tagRefId": []}, {"tagRefId": 1}])
    data["tags"] = [{"id": 1, "name": "digital", "type": "Play"}]
    assert play_of(loaded(data), 1).online
