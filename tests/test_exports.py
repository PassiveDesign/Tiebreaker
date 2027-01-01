from tests import exports


def references(data: exports.Json) -> list[tuple[int, str, int]]:
    """Every reference that leads nowhere, as (play number, list, id)."""
    ids = {
        name: {item["id"] for item in data[name]}
        for name in ("games", "players", "locations", "tags")
    }
    missing = []
    for item in data["plays"]:
        number = int(item["uuid"][-12:])
        refs = [("games", item["gameRefId"]), ("locations", item["locationRefId"])]
        refs += [("players", entry["playerRefId"]) for entry in item["playerScores"]]
        refs += [("games", used["gameRefId"]) for used in item["expansionPlays"]]
        refs += [("tags", tag["tagRefId"]) for tag in item.get("tags", [])]
        missing += [(number, name, ref) for name, ref in refs if ref not in ids[name]]
    return missing


def test_every_reference_resolves_but_those_of_case_20() -> None:
    assert references(exports.everything()) == [(20, "locations", 99), (20, "players", 99)]
    assert references(exports.later()) == [(20, "locations", 599), (20, "players", 599)]


def test_no_uuid_or_id_repeats() -> None:
    data = exports.everything()
    for name in ("games", "players", "locations", "plays"):
        uuids = [item["uuid"] for item in data[name]]
        assert len(uuids) == len(set(uuids)), name


def test_a_later_export_shares_no_id() -> None:
    first, second = exports.everything(), exports.later()
    for name in ("games", "players", "locations", "tags"):
        assert not {item["id"] for item in first[name]} & {item["id"] for item in second[name]}
    assert all(item["uuid"] != item["uuid"].lower() for item in second["plays"][:-1])


def test_the_large_export_is_over_a_mebibyte() -> None:
    assert len(exports.text_of(exports.large()).encode()) > 1024 * 1024
