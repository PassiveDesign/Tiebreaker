#!/usr/bin/env bash
# Back up, damage or remove /config, and restore with the documented commands themselves.
# Usage: scripts/ci/restore_check.sh <image>   (run from the repository root)
set -euo pipefail

image="${1:?usage: restore_check.sh <image>}"
repo="$PWD"
name=tiebreaker
base=http://127.0.0.1:8486
work="$(mktemp -d)"
chmod 755 "$work"
flavor=start
version="$(sed -n 's/^__version__ = "\(.*\)"$/\1/p' "$repo/server/tiebreaker/__init__.py")"

E2E_PHRASE="$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"
echo "::add-mask::$E2E_PHRASE"
export E2E_PHRASE

pass() { echo "PASS $flavor $1"; }
fail() { echo "FAIL $flavor $1" >&2; exit 1; }

cleanup() {
    status=$?
    if [ "$status" -ne 0 ]; then
        echo "--- container log ---"
        docker logs "$name" 2>&1 | sed -E 's/(setup code: )[0-9a-f]+/\1****/' || true
    fi
    docker rm -f -v "$name" >/dev/null 2>&1 || true
    sudo rm -rf "$work" /mnt/user/backups/tiebreaker || true
    exit "$status"
}
trap cleanup EXIT

# The documented command of one name, run exactly as it is written.
documented() { bash -c "set -euo pipefail; $(python3 "$repo/scripts/ci/doc_block.py" "$repo/docs/BACKUP.md" "$1")"; }

healthy() {
    for _ in $(seq 1 120); do
        if [ "$(docker inspect -f '{{.State.Health.Status}}' "$name")" = healthy ]; then
            return 0
        fi
        sleep 1
    done
    fail "not healthy within 120 s"
}

house() { python3 "$repo/scripts/ci/household.py" "$base" "$work/cookies" "$@"; }

setup_code() { docker logs "$name" 2>&1 | sed -n 's/.*Tiebreaker setup code: \([0-9a-f]\{16\}\).*/\1/p' | tail -n 1; }

# A shell in a container of its own on the same /config, as root.
on_config() { docker run --rm --volumes-from "$name" --entrypoint sh "$image" -c "$1"; }
python_on_config() { docker run --rm --volumes-from "$name" --entrypoint python "$image" -c "$1"; }

checksum() {
    on_config "find /config -type f ! -name .running ! -name '*.db-shm' -exec sha256sum {} + | sort -k 2 | sha256sum"
}

start_compose() {
    uid=1000 gid=1000
    mkdir -p "$work/compose"
    cp "$repo/docker-compose.yml" "$work/compose/"
    docker tag "$image" "ghcr.io/passivedesign/tiebreaker:$version"
    (cd "$work/compose" && docker compose up -d)
}

start_unraid() {
    uid=99 gid=100
    mkdir -p "$work/appdata"
    docker run -d --name "$name" --dns 127.0.0.1 -e TIEBREAKER_PUID=99 -e TIEBREAKER_PGID=100 \
        -p 127.0.0.1:8486:8486 -v "$work/appdata:/config" "$image" >/dev/null
}

start() { if [ "$flavor" = as-in-the-compose-file ]; then start_compose; else start_unraid; fi; }

owned() {
    local strangers
    strangers="$(docker exec "$name" find /config \( ! -user "$uid" -o ! -group "$gid" \))"
    [ -z "$strangers" ] || fail "$1 not owned by $uid:$gid after $2: $strangers"
}

# After each restore: the same records, everyone signed out, the feed starts again.
restored() { # number, what was broken
    healthy
    [ "$(house status-of GET /overview)" = 401 ] || fail "$1 the old sign-in still works after $2"
    [ "$(house since "$cursor")" = 410 ] || fail "$1 a later cursor is accepted after $2"
    [ "$(house summary)" = "$before" ] || fail "$1 counts or records differ after $2"
    owned "$1" "$2"
    docker exec "$name" sh -c 'ls -d /config/before-restore-*' >/dev/null ||
        fail "$1 the data before the restore was not kept after $2"
    pass "$1 restored after $2: same counts and hashes, signed out, 410, owned by $uid:$gid"
}

refused() { # what is damaged
    local sum
    docker stop "$name" >/dev/null
    sum="$(checksum)"
    if documented restore; then
        fail "5 a backup with $1 damaged was restored"
    fi
    [ "$(checksum)" = "$sum" ] || fail "5 /config changed although $1 was damaged"
    docker start "$name" >/dev/null
    healthy
    pass "5 refused with $1 damaged, nothing changed, and the server starts again"
}

newest() { documented list | awk 'NR == 1 {print $1}'; }

flip() { # a file below /config: change one byte in its middle
    python_on_config "from pathlib import Path
path = Path('/config') / '$1'
data = bytearray(path.read_bytes())
data[len(data) // 2] ^= 255
path.write_bytes(data)"
}

check() {
    local code backup first listed held copied nightly=""
    rm -f "$work/cookies"
    healthy
    code="$(setup_code)"
    [ -n "$code" ] || fail "no setup code"
    echo "::add-mask::$code"
    house setup "$code"
    for _ in $(seq 1 180); do
        if docker exec "$name" sh -c 'ls -d /config/backups/*-nightly' >/dev/null 2>&1; then
            nightly=yes
            break
        fi
        sleep 1
    done
    [ -n "$nightly" ] || fail "0 no nightly backup within 180 s"
    pass "0 a nightly backup was made without being asked"
    # Names are dated to the second, and two of one second are not ordered by which came first.
    sleep 1

    house populate
    house backup
    documented list | tee "$work/list"
    head -n 1 "$work/list" | grep -q -- '-asked.* 5 plays  3 games' || fail "1 the list does not show the backup"
    before="$(house summary)"
    pass "1 backed up and listed: $(printf '%s' "$before" | python3 -c 'import json,sys; print(json.load(sys.stdin)["counts"])')"

    house add "After The Backup"
    cursor="$(house cursor)"
    docker stop "$name" >/dev/null
    on_config 'rm -f /config/tiebreaker.db-wal /config/tiebreaker.db-shm && truncate -s 100 /config/tiebreaker.db'
    documented restore
    restored 2 "a database cut short"

    house add "After The Backup"
    cursor="$(house cursor)"
    docker stop "$name" >/dev/null
    on_config 'find /config -mindepth 1 -maxdepth 1 ! -name backups -exec rm -rf {} +'
    documented restore
    restored 2 "everything but the backups removed"

    house add "After The Backup"
    cursor="$(house cursor)"
    rm -rf "$work/copy" && mkdir "$work/copy"
    (cd "$work/copy" && documented copy-out)
    docker rm -f -v "$name" >/dev/null
    sudo rm -rf "$work/compose" "$work/appdata"
    start
    healthy
    [ -n "$(setup_code)" ] || fail "3 the new container is not empty"
    echo "::add-mask::$(setup_code)"
    (cd "$work/copy" && documented copy-back)
    documented restore
    restored 3 "an empty container and an empty /config"

    if docker run --rm --volumes-from "$name" "$image" restore latest 2>"$work/refused"; then
        fail "4 a restore beside a running server was accepted"
    fi
    grep -q 'still running' "$work/refused" || fail "4 refused for another reason: $(cat "$work/refused")"
    healthy
    pass "4 a restore without the stop is refused and the server goes on"

    backup="$(newest)"
    flip "backups/$backup/tiebreaker.db"
    refused "one byte of the database"
    flip "backups/$backup/tiebreaker.db"

    house summary >/dev/null
    first="$(documented list | awk '!/damaged/ {last = $1} END {print last}')"
    for _ in $(seq 1 15); do house backup; done
    listed="$(documented list | grep -vc damaged)"
    [ "$listed" = 14 ] || fail "6 $listed backups are listed"
    if documented list | grep -q "^$first "; then
        fail "6 the oldest one is still there"
    fi
    python_on_config 'from pathlib import Path
from datetime import UTC
from tiebreaker.backups import Backups, verify
from tiebreaker.clock import SystemClock
backups = Backups(Path("/config"), SystemClock(), UTC, "UTC")
for backup in backups.good():
    verify(backups.folder / backup.name, backup)' || fail "6 one does not pass its check"
    pass "6 fifteen more backups leave 14, all sound, and the oldest is gone"

    # As the root that Unraid's terminal is. Into an empty folder: the run before left its own.
    sudo rm -rf /mnt/user/backups/tiebreaker
    sudo bash -c "set -euo pipefail; $(python3 "$repo/scripts/ci/doc_block.py" "$repo/docs/BACKUP.md" copy-out-unraid)"
    held="$(on_config "cd /config/backups && find . -type f -exec sha256sum {} + | sort -k 2 | sha256sum")"
    copied="$(sudo sh -c 'cd /mnt/user/backups/tiebreaker && find . -type f -exec sha256sum {} + | sort -k 2 | sha256sum')"
    [ "$held" = "$copied" ] || fail "7 the copy differs"
    pass "7 copy-out-unraid holds the same files"
}

sudo mkdir -p /mnt/user
sudo chown "$(id -u)" /mnt/user

for flavor in as-in-the-compose-file as-on-Unraid; do
    docker rm -f -v "$name" >/dev/null 2>&1 || true
    start
    check
    docker rm -f -v "$name" >/dev/null
done
