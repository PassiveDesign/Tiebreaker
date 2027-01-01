#!/usr/bin/env bash
# Start the image and check what only a real container can show.
# Usage: scripts/ci/container_check.sh <image>   (run from the repository root)
set -euo pipefail

image="${1:?usage: container_check.sh <image>}"
name="tiebreaker-check-$$"
port=9000
base="http://127.0.0.1:$port"

pass() { echo "PASS $1"; }
fail() { echo "FAIL $1" >&2; exit 1; }

show_log() {
    docker logs "$name" 2>&1 | sed -E 's/(setup code: )[0-9a-f]+/\1****/' || true
}

cleanup() {
    status=$?
    if [ "$status" -ne 0 ]; then
        echo "--- container log ---"
        show_log
    fi
    docker rm -f "$name" "$name-root" >/dev/null 2>&1 || true
    docker volume rm "$name" >/dev/null 2>&1 || true
    exit "$status"
}
trap cleanup EXIT

wait_healthy() {
    for _ in $(seq 1 60); do
        if [ "$(docker inspect -f '{{.State.Health.Status}}' "$name")" = healthy ]; then
            return 0
        fi
        sleep 1
    done
    return 1
}

post() {
    curl --silent --output /dev/null --write-out '%{http_code}' --max-time 10 \
        -H 'Content-Type: application/json' -H 'X-Tiebreaker-CSRF: 1' \
        --data-binary @- "$base$1"
}

docker volume create "$name" >/dev/null
docker run -d --name "$name" \
    -e TIEBREAKER_PUID=12345 -e TIEBREAKER_PGID=23456 -e TIEBREAKER_PORT=$port \
    -p "127.0.0.1:$port:$port" -v "$name:/config" "$image" >/dev/null
wait_healthy || fail "1 not healthy within 60 s"
pass "1 healthy"

version="$(sed -n 's/^__version__ = "\(.*\)"$/\1/p' server/tiebreaker/__init__.py)"
reply="$(curl --silent --fail --max-time 10 "$base/api/health")"
[ -n "$version" ] && [ "$reply" = "{\"status\":\"ok\",\"version\":\"$version\"}" ] ||
    fail "2 health replied $reply"
pass "2 health returns version $version"

# 'docker exec id' would show the exec user, so read the server process itself.
ids="$(docker exec "$name" cat /proc/1/status | awk '/^(Uid|Gid):/ {print $1, $2, $3, $4, $5}')"
[ "$ids" = "$(printf 'Uid: 12345 12345 12345 12345\nGid: 23456 23456 23456 23456')" ] ||
    fail "3 server process runs as: $ids"
pass "3 server process runs as 12345:23456"

owner="$(docker exec "$name" stat -c '%u:%g' /config/tiebreaker.db)"
[ "$owner" = "12345:23456" ] || fail "4 database belongs to $owner"
pass "4 database belongs to 12345:23456"

sqlite="$(docker exec "$name" python -c '
import sqlite3
from tiebreaker.db import sqlite_has_wal_fix
assert sqlite_has_wal_fix(sqlite3.sqlite_version_info), sqlite3.sqlite_version
print(sqlite3.sqlite_version)
')" || fail "5 SQLite lacks the WAL fix"
pass "5 SQLite $sqlite has the WAL fix"

code="$(docker logs "$name" 2>&1 | sed -n 's/.*Tiebreaker setup code: \([0-9a-f]\{16\}\).*/\1/p')"
[ -n "$code" ] || fail "6 no setup code in the log"
phrase="$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"
status="$(printf '{"code":"%s","username":"first","display_name":"First","password":"%s"}' \
    "$code" "$phrase" | post /api/v1/setup)"
[ "$status" = 201 ] || fail "6 setup answered $status"
docker restart "$name" >/dev/null
wait_healthy || fail "6 not healthy after a restart"
status="$(printf '{"username":"first","password":"%s"}' "$phrase" | post /api/v1/session)"
[ "$status" = 200 ] || fail "6 sign-in after restart answered $status"
lines="$(docker logs "$name" 2>&1 | grep -c 'Tiebreaker setup code' || true)"
[ "$lines" = 1 ] || fail "6 setup code logged $lines times"
pass "6 account survives a restart and the setup code was logged once"

page="$(curl --silent --fail --max-time 10 -H 'Accept: text/html' "$base/")" || fail "9 no page at /"
script="$(printf '%s' "$page" | grep -o '/assets/[^"]*\.js' | head -n 1)"
[ -n "$script" ] || fail "9 the page names no script"
headers="$(curl --silent --fail --max-time 10 --output /dev/null --dump-header - "$base$script")" ||
    fail "9 the script $script is not served"
case "$headers" in *immutable*) ;; *) fail "9 the script is not marked immutable" ;; esac
pass "9 the web app is served"

worker="$(curl --silent --fail --max-time 10 "$base/sw.js")" || fail "9 no service worker at /sw.js"
assets="$(printf '%s' "$page" | grep -o '/assets/[^"]*' | sort -u)"
for asset in $assets; do
    case "$worker" in *"\"$asset\""*) ;; *) fail "9 the service worker does not store $asset" ;; esac
done
pass "9 the service worker stores every file the page names"

# Another site, holding the session cookie and even the right token, changes nothing.
jar="$(mktemp)"
reply="$(printf '{"username":"first","password":"%s"}' "$phrase" |
    curl --silent --fail --max-time 10 --cookie-jar "$jar" -H 'Content-Type: application/json' \
        -H 'X-Tiebreaker-CSRF: 1' --data-binary @- "$base/api/v1/session")" || fail "10 sign-in failed"
token="$(printf '%s' "$reply" | python3 -c 'import json,sys; print(json.load(sys.stdin)["csrf_token"])')"
users() { curl --silent --fail --max-time 10 --cookie "$jar" "$base/api/v1/users"; }
intruder() { # extra curl options
    printf '{"username":"intruder","display_name":"Intruder","password":"%s"}' "$phrase" |
        curl --silent --output /dev/null --write-out '%{http_code}' --max-time 10 --cookie "$jar" \
            -H 'Content-Type: application/json' "$@" --data-binary @- "$base/api/v1/users"
}
before="$(users)"
status="$(intruder -H "X-Tiebreaker-CSRF: $token" -H 'Origin: https://evil.example.test')"
[ "$status" = 403 ] || fail "10 a foreign origin was answered $status"
status="$(intruder)"
[ "$status" = 403 ] || fail "10 a request without the header was answered $status"
[ "$(users)" = "$before" ] || fail "10 the list of users changed"
rm -f "$jar"
pass "10 another site cannot trigger a change"

wrong() { printf '{"username":"nobody","password":"wrong guess"}'; }
for attempt in $(seq 1 10); do
    status="$(wrong | post /api/v1/session)"
    [ "$status" = 401 ] || fail "11 wrong sign-in $attempt answered $status"
done
headers="$(wrong | curl --silent --output /dev/null --dump-header - --max-time 10 \
    -H 'Content-Type: application/json' -H 'X-Tiebreaker-CSRF: 1' --data-binary @- "$base/api/v1/session")"
printf '%s' "$headers" | grep -q '^HTTP/[0-9.]* 429' || fail "11 the eleventh sign-in was not refused"
printf '%s' "$headers" | grep -qi '^retry-after: [0-9]' || fail "11 no Retry-After"
pass "11 sign-in is rate-limited"

notices="$(curl --silent --fail --max-time 10 "$base/third-party.txt")" || fail "12 no third-party.txt"
for text in 'react 19.3.1' 'IBM Plex Sans' 'JetBrains Mono'; do
    case "$notices" in *"$text"*) ;; *) fail "12 notice missing: $text" ;; esac
done
docker exec "$name" python -c '
from importlib.metadata import distributions

without = [
    found.metadata["Name"]
    for found in distributions(path=["/opt/venv/lib/python3.12/site-packages"])
    if not any(
        ".dist-info" in str(file) and any(word in str(file).upper() for word in ("LICEN", "COPYING"))
        for file in found.files or []
    )
]
assert not without, without
' || fail "12 a Python package ships without its licence file"
pass "12 the notices ship"

docker exec "$name" python -c 'import zoneinfo; zoneinfo.ZoneInfo("Australia/Sydney")' ||
    fail "14 the image knows no time zones"
pass "14 time zone names are known"

docker stop "$name" >/dev/null
exit_code="$(docker inspect -f '{{.State.ExitCode}}' "$name")"
[ "$exit_code" = 0 ] || [ "$exit_code" = 143 ] || fail "7 stop ended with $exit_code"
pass "7 stop ended with $exit_code"

refused=0
timeout 30 docker run --name "$name-root" -e TIEBREAKER_PUID=0 "$image" >/dev/null 2>&1 ||
    refused=$?
[ "$refused" = 2 ] || fail "8 TIEBREAKER_PUID=0 ended with $refused"
pass "8 TIEBREAKER_PUID=0 is refused"
