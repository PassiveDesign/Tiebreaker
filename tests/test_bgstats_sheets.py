from typing import Any

import pytest

from tests import exports
from tests.exports import meta, row, section, sheet, uid
from tiebreaker.bgstats.read import Play, read
from tiebreaker.bgstats.sheets import (
    BadSheet,
    Sheet,
    differs,
    owners,
    player_total,
    read_sheet,
)

ONE, TWO = uid("player", 1), uid("player", 2)


def play_of(case: int) -> Play:
    export = read(exports.text_of(exports.everything()))
    [found] = [play for play in export.plays if play.uuid == uid("play", case)]
    return found


def sheet_of(text: str | None) -> Sheet:
    found = read_sheet(text)
    assert found is not None
    return found


@pytest.mark.parametrize("case", [11, 16, 116, 1])
def test_no_sheet(case: int) -> None:
    assert read_sheet(play_of(case).sheet) is None


def test_keys_of_nobody_are_unmatched() -> None:
    play = play_of(12)
    found = sheet_of(play.sheet)
    assert [cell.key for cell in found.cells] == [uid("other", 1), uid("other", 2)]
    assert owners(found, play.entries) == [None, None]
    assert not differs(found, play.entries)


def test_a_filled_sheet_adds_up() -> None:
    play = play_of(15)
    found = sheet_of(play.sheet)
    assert [part["kind"] for part in found.layout["sections"]] == ["group", "round"]
    lines = found.layout["sections"][0]["rows"]
    assert [line["type"] for line in lines] == ["number", "number", "checkbox", "radio"]
    assert [line["negative"] for line in lines] == [False, True, False, False]
    assert (lines[2]["value"], lines[3]["value"]) == ("3", "2")
    # The repeated round is one line of the layout, filled twice.
    rounds = found.layout["sections"][1]
    assert [line["label"] for line in rounds["rows"]] == ["Round One"]
    assert {cell.address for cell in found.cells if cell.address[0] == "1"} == {
        "1.0.0.0",
        "1.1.0.0",
    }
    assert (player_total(found, ONE), player_total(found, TWO)) == (27, 23)
    assert owners(found, play.entries).count(0) == 5
    assert None not in owners(found, play.entries)
    assert not differs(found, play.entries)
    assert player_total(found, "nobody") is None


@pytest.mark.parametrize("stored", ["5", "-5"])
def test_a_negative_line_counts_against_the_total(stored: str) -> None:
    text = sheet(
        [
            section(
                1,
                [
                    row("Line One", 2, {ONE: "20"}),
                    row("Line Two", 3, {ONE: stored}, negative=True),
                ],
            )
        ]
    )
    assert player_total(sheet_of(text), ONE) == 15


def filled(*values: str) -> str:
    return sheet([section(1, [row("Line One", 2, {ONE: value}) for value in values])])


def test_the_layout_does_not_depend_on_what_was_filled_in() -> None:
    empty, once, thrice = sheet_of(filled("")), sheet_of(filled("4")), sheet_of(filled(*"123"))
    assert empty.cells == ()
    assert empty.layout_hash == once.layout_hash == thrice.layout_hash
    assert [cell.address for cell in thrice.cells] == ["0.0.0.0", "0.0.0.1", "0.0.0.2"]  # noqa: S104 - cell addresses
    for secret in (ONE, "templateId", "scores"):
        assert secret not in thrice.layout_text


def test_the_same_template_with_another_definition_is_another_line() -> None:
    text = sheet(
        [
            section(
                1,
                [row("Line One", 2), row("Line Two", 2), row("Line One", 3) | {"templateId": None}],
            )
        ]
    )
    assert len(sheet_of(text).layout["sections"][0]["rows"]) == 3


def test_a_label_comes_in_the_sheets_language() -> None:
    line = row("Line One", 2) | {"label-de": "Zeile Eins", "label-fr": "Ligne Un"}
    german = sheet_of(sheet([section(1, [line])], lang="de")).layout["sections"][0]["rows"][0]
    assert german["label"] == "Zeile Eins"
    assert german["labels"] == {"de": "Zeile Eins", "fr": "Ligne Un"}
    other = sheet_of(sheet([section(1, [line])], lang="it")).layout["sections"][0]["rows"][0]
    assert other["label"] == "Line One"


@pytest.mark.parametrize("with_score_uuid", [True, False])
def test_two_nameless_players(with_score_uuid: bool) -> None:
    nameless = uid("player", exports.NAMELESS)
    first, second = uid("other", 1), uid("other", 2)

    def seat(key: str) -> dict[str, Any]:
        entry = exports.score(exports.NAMELESS, "3")
        return entry | ({"metaData": meta(scoreUuid=key.upper())} if with_score_uuid else {})

    keys = (first, second) if with_score_uuid else (nameless, nameless)
    cells = {keys[0]: "3", keys[1]: "3"}
    data = exports.export(
        games=[exports.game(1)],
        players=[exports.player(exports.NAMELESS, "Anonymous player", isAnonymous=True)],
        plays=[
            exports.play(
                1,
                1,
                "2020-01-01",
                [seat(first), seat(second)],
                scoresheet=sheet([section(1, [row("Line One", 2, cells)])]),
            )
        ],
    )
    [play] = read(exports.text_of(data)).plays
    found = sheet_of(play.sheet)
    assert owners(found, play.entries) == ([0, 1] if with_score_uuid else [None])


def test_a_sheet_that_disagrees_with_the_score() -> None:
    play = play_of(15)
    other = play_of(1)  # the same players with other scores
    assert differs(sheet_of(play.sheet), other.entries)


def test_unknown_keys_do_no_harm() -> None:
    line = row("Line One", 2, {ONE: "4"}, colour="red", somethingNew={"a": 1})
    found = sheet_of(sheet([section(1, [line], another=True)]))
    assert player_total(found, ONE) == 4


@pytest.mark.parametrize(
    "text",
    [
        "not json",
        "[]",
        "3",
        '{"groups": 4}',
        '{"groups": [1]}',
        '{"rounds": [{"rows": [{"scores": []}]}]}',
        "[" * 101 + "]" * 101,
    ],
)
def test_an_unreadable_sheet(text: str) -> None:
    with pytest.raises(BadSheet):
        read_sheet(text)


def test_every_feature_of_a_layout() -> None:
    data = exports.full_sheet()
    found = sheet_of(data["plays"][0]["scoresheet"])
    group, rounds = found.layout["sections"]
    assert (group["kind"], rounds["kind"]) == ("group", "round")
    assert (group["has_subtotal"], rounds["is_extra"]) == (True, True)
    lines = {line["label"]: line for line in group["rows"]}
    assert found.layout["lang"] == "de"
    assert lines["Line One (de)"]["labels"] == {"de": "Line One (de)"}
    assert rounds["rows"][0]["label"] == "{row}. (de)"
    assert lines["Line Two (de)"]["negative"] is True
    assert [line["label"] for line in group["rows"]][2] == "Line Three (de)"
    assert lines["Line Three (de)"]["repeatable"] is True
    assert lines["Line Extra (de)"]["is_extra"] is True
    one = lines["Line One (de)"]
    assert (one["color"], one["text_color"]) == ("#1b7f4d", "#ffffff")
    assert (lines["Line Two (de)"]["color"], lines["Line Three (de)"]["color"]) == (
        "aa3311",
        "#12345",
    )
    assert lines["Line Expansion (de)"]["show_with_expansions"] == [exports.BGG_EXPANSION]
    assert lines["Line Crowd (de)"]["min_players"] == 3
    assert lines["Line Pair (de)"]["max_players"] == 2
    assert (lines["Line Tick (de)"]["type"], lines["Line Tick (de)"]["value"]) == ("checkbox", "3")
    assert (lines["Line Choice (de)"]["type"], lines["Line Choice (de)"]["value"]) == ("radio", "5")
    assert lines["Line One (de)"]["type"] == "number"
    assert found.repeats == {"1": 3, "0.0.2": 2}
    assert {"10+5", "0"} <= {cell.score.text for cell in found.cells}
    assert (player_total(found, ONE), player_total(found, TWO)) == (31, 30)
