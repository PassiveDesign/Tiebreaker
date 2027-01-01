#!/usr/bin/env bash
# Run the browser tests against the built image.
# Usage: scripts/ci/e2e.sh <image> [playwright arguments]   (run from the repository root)
set -euo pipefail

image="${1:?usage: e2e.sh <image> [playwright arguments]}"
shift
run="tiebreaker-e2e-$$"
servers="main fresh work many"

fail() { echo "FAIL $1" >&2; exit 1; }

cleanup() {
    status=$?
    for server in $servers; do
        if [ "$status" -ne 0 ]; then
            echo "--- $server container log ---"
            docker logs "$run-$server" 2>&1 | sed -E 's/(setup code: )[0-9a-f]+/\1****/' || true
        fi
        docker rm -f "$run-$server" >/dev/null 2>&1 || true
        docker volume rm "$run-$server" >/dev/null 2>&1 || true
    done
    exit "$status"
}
trap cleanup EXIT

start() { # name port [docker run options]
    local server="$1" port="$2"
    shift 2
    docker volume create "$run-$server" >/dev/null
    docker run -d --name "$run-$server" \
        -e TIEBREAKER_PUID=12345 -e TIEBREAKER_PGID=23456 -e "TIEBREAKER_PORT=$port" \
        -p "127.0.0.1:$port:$port" -v "$run-$server:/config" "$@" "$image" >/dev/null
    for _ in $(seq 1 60); do
        if [ "$(docker inspect -f '{{.State.Health.Status}}' "$run-$server")" = healthy ]; then
            return 0
        fi
        sleep 1
    done
    fail "$server is not healthy within 60 s"
}

setup_code() {
    docker logs "$run-$1" 2>&1 | sed -n 's/.*Tiebreaker setup code: \([0-9a-f]\{16\}\).*/\1/p'
}


E2E_PASSPHRASE="$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"
echo "::add-mask::$E2E_PASSPHRASE"
export E2E_PASSPHRASE
export E2E_MAIN_URL=http://127.0.0.1:9100
export E2E_FRESH_URL=http://127.0.0.1:9101
export E2E_WORK_URL=http://127.0.0.1:9102
export E2E_MANY_URL=http://127.0.0.1:9103

# New servers with empty data, and their setup codes. "fresh" has nobody set up, "main" is only
# read, "work" is written to and "many" is given thousands of plays.
start main 9100
start fresh 9101
start work 9102
start many 9103
E2E_MAIN_CODE="$(setup_code main)"
E2E_FRESH_CODE="$(setup_code fresh)"
E2E_WORK_CODE="$(setup_code work)"
E2E_MANY_CODE="$(setup_code many)"
for code in "$E2E_MAIN_CODE" "$E2E_FRESH_CODE" "$E2E_WORK_CODE" "$E2E_MANY_CODE"; do
    [ -n "$code" ] || fail "no setup code in a log"
    echo "::add-mask::$code"
done
export E2E_MAIN_CODE E2E_FRESH_CODE E2E_WORK_CODE E2E_MANY_CODE

cd web
npx playwright test "$@"
