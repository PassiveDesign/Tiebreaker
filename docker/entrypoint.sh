#!/bin/sh
# Run the server as TIEBREAKER_PUID:TIEBREAKER_PGID, never as root.
set -eu

PUID="${TIEBREAKER_PUID:-1000}"
PGID="${TIEBREAKER_PGID:-1000}"

for pair in "TIEBREAKER_PUID=$PUID" "TIEBREAKER_PGID=$PGID"; do
    name="${pair%%=*}"
    value="${pair#*=}"
    case "$value" in
        *[!0-9]*) echo "$name must be a number other than 0" >&2; exit 2 ;;
    esac
    if [ "$value" -eq 0 ]; then
        echo "$name must be a number other than 0" >&2
        exit 2
    fi
done

export TZ="${TIEBREAKER_TZ:-UTC}"

if [ "$(id -u)" -eq 0 ]; then
    mkdir -p /config
    if [ "$(stat -c '%u:%g' /config)" != "$PUID:$PGID" ]; then
        chown -R "$PUID:$PGID" /config
    fi
    exec su-exec "$PUID:$PGID" python -m tiebreaker "$@"
fi

exec python -m tiebreaker "$@"
