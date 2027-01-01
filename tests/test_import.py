"""The import itself, on a database, with invented exports."""

import json
import sqlite3
from collections.abc import Callable, Iterable, Mapping
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest

from tests import exports
from tests.exports import uid
from tiebreaker.bgstats.plan import Plan, plan
from tiebreaker.bgstats.read import content_digest, read
from tiebreaker.bgstats.write import Refused, Result, write
from tiebreaker.db import Database
from tiebreaker.migrate import migrate

NOW = datetime(2027, 1, 2, 3, 4, 5, tzinfo=UTC)
USER, OTHER_USER = "user-one", "user-two"


@pytest.fixture
def database(tmp_path: Path) -> Database:
    migrate(tmp_path / "a.db")
    database = Database(tmp_path / "a.db")
    with database.write() as connection:
        for user_id in (USER, OTHER_USER):
            connection.execute(
                "INSERT INTO users"
                " (id, username, display_name, password_hash, created_at, updated_at)"
                " VALUES (?, ?, 'Someone', 'x', 'now', 'now')",
                (user_id, user_id),
            )
    return database


def preview(database: Database, data: exports.Json) -> Plan:
    with database.read() as connection:
        return plan(connection, read(exports.text_of(data)))


def bring_in(
    database: Database,
    data: exports.Json,
    logins: Mapping[str, str] | None = None,
    changes: Iterable[tuple[str, str]] = (),
) -> Result:
    export = read(exports.text_of(data))
    with database.write() as connection:
        return write(
            connection,
            export,
            plan(connection, export),
            actor_id=USER,
            now=NOW,
            logins=logins or {},
            changes=changes,
        )


def dump(database: Database) -> dict[str, list[tuple[object, ...]]]:
    with database.read() as connection:
        names = connection.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
        return {
            table: sorted(
                (tuple(row) for row in connection.execute(f"SELECT * FROM {table}")),  # noqa: S608
                key=repr,
            )
            for table in [row[0] for row in names.fetchall()]
        }


def query(database: Database, sql: str, *values: object) -> list[tuple[Any, ...]]:
    with database.read() as connection:
        return [tuple(row) for row in connection.execute(sql, values)]


def entity(database: Database, kind: str, number: int) -> str:
    [(found,)] = query(
        database,
        "SELECT entity_id FROM import_links WHERE kind = ? AND source_uuid = ?",
        kind,
        uid(kind, number),
    )
    return str(found)


def seats(database: Database, case: int) -> list[sqlite3.Row]:
    play_id = entity(database, "play", case)
    with database.read() as connection:
        return connection.execute(
            "SELECT * FROM play_players WHERE play_id = ? ORDER BY position", (play_id,)
        ).fetchall()


def column(database: Database, case: int, name: str) -> Any:
    [(value,)] = query(
        database,
        f"SELECT {name} FROM plays WHERE id = ?",  # noqa: S608
        entity(database, "play", case),
    )
    return value


def count(database: Database, table: str) -> int:
    [(number,)] = query(database, f"SELECT COUNT(*) FROM {table}")  # noqa: S608
    return int(number)


def file_winners(case: int) -> list[bool]:
    [play] = [play for play in exports.everything()["plays"] if play["uuid"] == uid("play", case)]
    return [entry["winner"] for entry in play["playerScores"]]


@pytest.fixture
def imported(database: Database) -> Database:
    bring_in(database, exports.everything())
    return database


def test_everything_arrives(database: Database) -> None:
    data = exports.everything()
    result = bring_in(database, data)
    assert result.import_id is not None
    assert result.added == {"game": 6, "player": 5, "place": 2, "play": len(data["plays"])}
    assert [count(database, table) for table in ("games", "players", "places", "plays")] == [
        6,
        5,
        2,
        len(data["plays"]),
    ]
    assert count(database, "play_originals") == len(data["plays"])
    assert query(database, "SELECT source, source_version FROM imports") == [
        ("bgstats", "v6.21.1 (6210101)")
    ]
    assert query(database, "PRAGMA foreign_key_check") == []
    everything = json.dumps(dump(database))
    assert exports.EMAIL not in everything and "example_user" not in everything


def test_cases_1_2_3_scores_are_text_first(imported: Database) -> None:
    assert [(seat["score_text"], seat["score_total"]) for seat in seats(imported, 1)] == [
        ("23+24-8", 39),
        ("20", 20),
    ]
    assert [(seat["score_text"], seat["score_total"]) for seat in seats(imported, 2)] == [
        ("7+7+5+6+", 25),
        ("9", 9),
    ]
    assert [(seat["score_text"], seat["score_total"]) for seat in seats(imported, 3)] == [
        (None, None),
        (None, None),
    ]


@pytest.mark.parametrize("case", [4, 5, 6, 14])
def test_cases_4_5_6_14_recorded_winners_are_kept(imported: Database, case: int) -> None:
    assert [bool(seat["winner"]) for seat in seats(imported, case)] == file_winners(case)


def test_cases_5_6_the_games_rules(imported: Database) -> None:
    lowest, coop = entity(imported, "game", 2), entity(imported, "game", 3)
    assert query(imported, "SELECT highest_wins FROM games WHERE id = ?", lowest) == [(0,)]
    assert query(imported, "SELECT cooperative, no_points FROM games WHERE id = ?", coop) == [
        (1, 1)
    ]
    assert column(imported, 6, "scoring_setting") == 6
    assert column(imported, 6, "manual_winner") == 1


def test_case_7_an_ignored_play(imported: Database) -> None:
    assert column(imported, 7, "ignored") == 1


def test_case_8_teams(imported: Database) -> None:
    assert column(imported, 8, "uses_teams") == 1
    assert [(seat["team"], seat["winner"]) for seat in seats(imported, 8)] == [
        ("Red", 1),
        ("Blue", 0),
        ("Red", 1),
        ("Blue", 0),
    ]


def test_case_9_two_nameless_players(imported: Database) -> None:
    nameless = entity(imported, "player", exports.NAMELESS)
    assert [(seat["player_id"], seat["name_on_play"]) for seat in seats(imported, 9)[1:]] == [
        (nameless, "Visitor A"),
        (nameless, "Visitor B"),
    ]


def test_case_10_a_game_as_its_own_expansion(imported: Database) -> None:
    play_id = entity(imported, "play", 10)
    assert query(imported, "SELECT * FROM play_expansions WHERE play_id = ?", play_id) == []


@pytest.mark.parametrize("case", [11, 16, 116])
def test_cases_11_16_no_sheet(imported: Database, case: int) -> None:
    assert column(imported, case, "sheet_version_id") is None


def test_case_12_cells_of_nobody_are_kept(imported: Database) -> None:
    cells = query(
        imported,
        "SELECT play_player_id, source_key, value_text FROM score_entries WHERE play_id = ?"
        " ORDER BY source_key",
        entity(imported, "play", 12),
    )
    assert cells == [(None, uid("other", 1), "11"), (None, uid("other", 2), "4")]
    assert [seat["score_text"] for seat in seats(imported, 12)] == ["11", "4"]


def test_case_13_a_very_long_play(imported: Database) -> None:
    assert column(imported, 13, "duration_minutes") == 18_000


def test_case_15_a_filled_sheet(imported: Database) -> None:
    version = column(imported, 15, "sheet_version_id")
    [(layout, name, usual)] = query(
        imported,
        "SELECT v.layout, s.name, s.is_usual FROM sheet_versions v JOIN sheets s"
        " ON s.id = v.sheet_id WHERE v.id = ?",
        version,
    )
    assert [part["kind"] for part in json.loads(layout)["sections"]] == ["group", "round"]
    # Case 12 used the game's other layout earlier, so this later one is numbered after it.
    assert (name, usual) == ("Sheet 2", 1)
    cells = query(
        imported,
        "SELECT p.position, SUM(CASE c.cell WHEN '0.0.1.0' THEN -ABS(c.value_total)"
        " ELSE c.value_total END) FROM score_entries c JOIN play_players p"
        " ON p.id = c.play_player_id WHERE c.play_id = ? GROUP BY p.position",
        entity(imported, "play", 15),
    )
    assert cells == [(0, 27), (1, 23)]


def test_case_17_both_plays_keep_their_entry_time(imported: Database) -> None:
    assert column(imported, 17, "entered_at") > column(imported, 117, "entered_at")
    assert column(imported, 17, "played_at") == column(imported, 117, "played_at")


def test_case_18_likely_duplicates_are_listed_and_both_kept(database: Database) -> None:
    found = preview(database, exports.everything()).likely_duplicates
    assert [sorted(pair["plays"]) for pair in found] == [[uid("play", 18), uid("play", 118)]]
    bring_in(database, exports.everything())
    assert entity(database, "play", 18) != entity(database, "play", 118)


def test_a_duplicate_of_a_play_already_here(imported: Database) -> None:
    data = exports.everything()
    data["plays"] = [item for item in data["plays"] if item["uuid"] == uid("play", 1)]
    data["plays"][0]["uuid"] = uid("play", 900)
    [pair] = preview(imported, data).likely_duplicates
    assert pair["plays"] == [uid("play", 900), None]


def test_case_19_digital_unposted_and_an_expansion(imported: Database) -> None:
    assert (column(imported, 19, "online"), column(imported, 1, "online")) == (1, 0)
    assert column(imported, 119, "bgg_play_id") is None
    assert column(imported, 1, "bgg_play_id") == 1001
    assert query(
        imported,
        "SELECT game_id, bgg_play_id FROM play_expansions WHERE play_id = ?",
        entity(imported, "play", 119),
    ) == [(entity(imported, "game", 5), 77)]


def test_case_20_unknown_references_and_what_is_left_out(database: Database) -> None:
    found = preview(database, exports.everything())
    assert found.left_out == {"tags": 1, "groups": 1, "challenges": 1}
    assert {name: value["total"] for name, value in found.deleted_objects.items()} == {
        "Play": 1,
        "Game": 1,
        "Player": 1,
        "Tag": 1,
    }
    bring_in(database, exports.everything())
    assert column(database, 20, "place_id") is None
    assert [seat["player_id"] for seat in seats(database, 20)] == [
        entity(database, "player", 1),
        None,
    ]


def test_the_preview_lists(database: Database) -> None:
    found = preview(database, exports.everything())
    assert found.counts()["play"] == {
        "new": len(exports.everything()["plays"]),
        "same": 0,
        "changed": 0,
        "deleted_here": 0,
        "unusable": 0,
    }

    def cases(items: Iterable[Mapping[str, Any]]) -> list[int]:
        return [int(item["uuid"][-12:]) for item in items]

    assert cases(found.long_durations) == [13]
    assert cases(found.ignored) == [7]
    assert cases(found.unknown_players) == [9, 20]
    assert cases(found.without_winner) == [6]
    assert found.without_winner[0]["cooperative"] is True
    codes = {(odd.code, int(str(odd.uuid)[-12:])) for odd in found.odd}
    assert codes == {
        ("own_expansion", 10),
        ("unmatched_cells", 12),
        ("unknown_player", 20),
        ("unknown_place", 20),
    }


def test_the_preview_changes_nothing(database: Database) -> None:
    before = dump(database)
    preview(database, exports.everything())
    assert dump(database) == before
    bring_in(database, exports.everything())
    before = dump(database)
    preview(database, exports.later())
    assert dump(database) == before


def test_the_same_file_twice_adds_nothing(imported: Database) -> None:
    before = dump(imported)
    result = bring_in(imported, exports.everything())
    assert (result.import_id, set(result.added.values())) == (None, {0})
    assert dump(imported) == before
    assert preview(imported, exports.everything()).counts()["play"]["new"] == 0


def test_a_later_file_adds_only_what_is_new(imported: Database) -> None:
    plays, players = count(imported, "plays"), count(imported, "players")
    found = preview(imported, exports.later())
    assert [(change.kind, change.uuid) for change in found.changed] == [("play", uid("play", 1))]
    assert found.changed[0].fields == {"comments": {"old": None, "new": "A comment added later"}}
    assert not found.changed[0].edited_here

    result = bring_in(imported, exports.later())
    assert result.added == {"game": 0, "player": 1, "place": 0, "play": 1}
    assert (count(imported, "plays"), count(imported, "players")) == (plays + 1, players + 1)
    assert column(imported, 1, "comments") is None  # offered, not applied
    assert column(imported, 14, "deleted_at") is None  # not in the file, still here


def test_an_approved_change_is_applied(imported: Database) -> None:
    seats_before = count(imported, "play_players")
    result = bring_in(imported, exports.later(), changes=[("play", uid("play", 1).upper())])
    assert result.changed["play"] == 1
    assert column(imported, 1, "comments") == "A comment added later"
    assert column(imported, 1, "version") == 2
    assert count(imported, "play_players") == seats_before + 2  # only those of the new play
    assert preview(imported, exports.later()).changed == ()
    play_id = entity(imported, "play", 1)
    feed = query(
        imported, "SELECT version, data FROM changes WHERE entity_id = ? ORDER BY seq", play_id
    )
    assert [version for version, _ in feed] == [1, 2]
    assert json.loads(feed[-1][1])["comments"] == "A comment added later"


def test_an_approved_change_of_a_sheet_and_its_cells(imported: Database) -> None:
    data = exports.everything()
    [play] = [item for item in data["plays"] if item["uuid"] == uid("play", 15)]
    play["scoresheet"] = play["scoresheet"].replace('"10+5"', '"10+6"')
    [change] = preview(imported, data).changed
    assert list(change.fields) == ["cells"]
    sheets_before, cells_before = count(imported, "sheets"), count(imported, "score_entries")
    bring_in(imported, data, changes=[("play", uid("play", 15))])
    assert (count(imported, "sheets"), count(imported, "score_entries")) == (
        sheets_before,
        cells_before,
    )


def test_a_renamed_game_is_offered_and_applied(imported: Database) -> None:
    data = exports.everything()
    data["games"][0]["name"] = "Example Game Renamed"
    [change] = preview(imported, data).changed
    assert (change.kind, change.fields) == (
        "game",
        {"name": {"old": "Example Game 1", "new": "Example Game Renamed"}},
    )
    bring_in(imported, data, changes=[("game", uid("game", 1))])
    assert query(
        imported, "SELECT name, version FROM games WHERE id = ?", entity(imported, "game", 1)
    ) == [("Example Game Renamed", 2)]


def test_an_edit_made_here_survives(imported: Database) -> None:
    with imported.write() as connection:
        connection.execute(
            "UPDATE plays SET comments = 'Mine', version = 2 WHERE id = ?",
            (entity(imported, "play", 1),),
        )
    bring_in(imported, exports.everything())
    assert column(imported, 1, "comments") == "Mine"
    assert preview(imported, exports.everything()).changed == ()
    [change] = preview(imported, exports.later()).changed
    assert change.edited_here
    assert change.fields["comments"] == {"old": "Mine", "new": "A comment added later"}
    bring_in(imported, exports.later())
    assert column(imported, 1, "comments") == "Mine"


def test_a_record_deleted_here_is_not_brought_back(imported: Database) -> None:
    with imported.write() as connection:
        connection.execute(
            "UPDATE plays SET deleted_at = 'then' WHERE id = ?", (entity(imported, "play", 1),)
        )
    found = preview(imported, exports.later())
    assert found.counts()["play"]["deleted_here"] == 1
    assert found.changed == ()
    bring_in(imported, exports.later())
    assert column(imported, 1, "deleted_at") == "then"


def test_deleted_objects_delete_nothing(imported: Database) -> None:
    data = exports.everything()
    data["deletedObjects"] = [
        {"uuid": item["uuid"], "objectType": kind}
        for name, kind in (("plays", "Play"), ("games", "Game"), ("players", "Player"))
        for item in data[name]
    ]
    before = dump(imported)
    found = preview(imported, data)
    assert found.deleted_objects["Play"]["here"] == len(data["plays"])
    assert bring_in(imported, data).import_id is None
    assert dump(imported) == before


def test_pairing_logins(imported: Database) -> None:
    result = bring_in(
        imported,
        exports.everything(),
        logins={USER: uid("player", 1), OTHER_USER: uid("player", 2).upper()},
    )
    assert result.import_id is not None and set(result.added.values()) == {0}
    assert query(
        imported, "SELECT user_id, version FROM players WHERE user_id IS NOT NULL ORDER BY 1"
    ) == [(USER, 2), (OTHER_USER, 2)]
    # Pairing is no edit of the file's fields, and asking again does nothing.
    again = bring_in(imported, exports.everything(), logins={USER: uid("player", 1)})
    assert again.import_id is None
    data = exports.everything()
    data["players"][0]["name"] = "Player Renamed"
    [change] = preview(imported, data).changed
    assert not change.edited_here


@pytest.mark.parametrize(
    "logins",
    [
        {"nobody": uid("player", 1)},
        {USER: uid("player", 99)},
        {USER: uid("player", exports.NAMELESS)},
        {USER: uid("player", 1), OTHER_USER: uid("player", 1)},
    ],
)
def test_a_login_that_cannot_be_paired(database: Database, logins: dict[str, str]) -> None:
    before = dump(database)
    with pytest.raises(Refused, match="bad_login"):
        bring_in(database, exports.everything(), logins=logins)
    assert dump(database) == before


@pytest.mark.parametrize(
    "logins", [{USER: uid("player", 2)}, {OTHER_USER: uid("player", 1)}], ids=["user", "player"]
)
def test_a_pairing_is_not_moved_by_an_import(imported: Database, logins: dict[str, str]) -> None:
    bring_in(imported, exports.everything(), logins={USER: uid("player", 1)})
    with pytest.raises(Refused, match="bad_login"):
        bring_in(imported, exports.everything(), logins=logins)


def test_a_change_that_was_not_offered_is_refused(imported: Database) -> None:
    with pytest.raises(Refused, match="bad_selection"):
        bring_in(imported, exports.everything(), changes=[("play", uid("play", 1))])


def test_a_layout_is_made_into_one_sheet(database: Database) -> None:
    filled = exports.sheet(
        [exports.section(1, [exports.row("Line One", 2, {uid("player", 1): "5"})])]
    )
    data = exports.export(
        games=[exports.game(1)],
        players=[exports.player(1, "Player One")],
        plays=[
            exports.play(n, 1, f"2020-01-0{n}", [exports.score(1, "5")], scoresheet=filled)
            for n in (1, 2)
        ],
    )
    bring_in(database, data)
    assert query(database, "SELECT name, is_usual FROM sheets") == [("Sheet 1", 1)]
    data["plays"].append(
        exports.play(3, 1, "2020-01-03", [exports.score(1, "5")], scoresheet=filled)
    )
    bring_in(database, data)
    assert (count(database, "sheets"), count(database, "sheet_versions")) == (1, 1)
    assert column(database, 3, "sheet_version_id") == column(database, 1, "sheet_version_id")


def case_of(data: exports.Json, case: int) -> exports.Json:
    [found] = [item for item in data["plays"] if item["uuid"] == uid("play", case)]
    return found  # type: ignore[no-any-return]


def _respaced(data: exports.Json) -> None:
    play = case_of(data, 15)
    play["scoresheet"] = json.dumps(json.loads(play["scoresheet"]), indent=3, sort_keys=True)


def _no_sheet_said_differently(data: exports.Json) -> None:
    del case_of(data, 11)["scoresheet"]
    case_of(data, 16)["scoresheet"] = "null"
    case_of(data, 116)["scoresheet"] = None


def _score_uuid_of_the_player(data: exports.Json) -> None:
    entry = case_of(data, 1)["playerScores"][0]
    entry["metaData"] = exports.meta(scoreUuid=uid("player", 1))


def _expansions_in_the_other_order(data: exports.Json) -> None:
    case_of(data, 119)["expansionPlays"].reverse()


def _two_expansions() -> exports.Json:
    data = exports.everything()
    case_of(data, 119)["expansionPlays"].append({"gameRefId": 6, "bggId": 78})
    return data


@pytest.mark.parametrize(
    "rewrite",
    [
        _respaced,
        _no_sheet_said_differently,
        _score_uuid_of_the_player,
        _expansions_in_the_other_order,
    ],
)
def test_another_way_of_writing_it_is_no_change(
    database: Database, rewrite: Callable[[exports.Json], None]
) -> None:
    bring_in(database, _two_expansions())
    data = _two_expansions()
    rewrite(data)
    before = dump(database)
    assert preview(database, data).changed == ()
    assert bring_in(database, data).import_id is None
    assert dump(database) == before


def test_the_same_edit_on_both_sides_is_no_change(imported: Database) -> None:
    with imported.write() as connection:
        connection.execute(
            "UPDATE plays SET comments = ?, version = version + 1 WHERE id = ?",
            ("A comment added later", entity(imported, "play", 1)),
        )
    assert preview(imported, exports.later()).changed == ()


def test_links_in_the_old_form_offer_only_real_changes(imported: Database) -> None:
    export = read(exports.text_of(exports.everything()))
    with imported.write() as connection:
        for play in export.plays:
            connection.execute(
                "UPDATE import_links SET content_digest = ? WHERE source_uuid = ?",
                (content_digest(play.content(), "1:"), play.uuid),
            )
        connection.execute(
            "UPDATE plays SET comments = 'Mine', version = version + 1 WHERE id = ?",
            (entity(imported, "play", 2),),
        )
    assert preview(imported, exports.everything()).changed == ()
    [change] = preview(imported, exports.later()).changed
    assert change.uuid == uid("play", 1)


def test_a_full_sheet_arrives_with_its_repeats(database: Database) -> None:
    bring_in(database, exports.full_sheet())
    stored = query(database, "SELECT sheet_repeats FROM plays ORDER BY played_on")
    assert [json.loads(row[0]) for row in stored] == [{"0.0.2": 2, "1": 3}] * 2
    again = bring_in(database, exports.full_sheet())
    assert (again.import_id, sum(again.added.values()), sum(again.changed.values())) == (None, 0, 0)
    assert preview(database, exports.full_sheet()).changed == ()


def test_a_play_from_before_repeats_were_kept_offers_nothing(database: Database) -> None:
    bring_in(database, exports.everything())
    with database.write() as connection:
        connection.execute("UPDATE plays SET sheet_repeats = NULL")
    assert not preview(database, exports.everything()).changed
