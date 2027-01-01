#!/bin/sh
# Run the server as TIEBREAKER_PUID:TIEBREAKER_PGID, never as root.
set -eu

PUID="${TIEBREAKER_PUID:-1000}"
PGID="${TIEBREAKER_PGID:-1000}"

# A command, such as "restore latest", is run by hand in a container that is given no
# settings: it acts as whoever owns /config, unless that is root.
if [ "$#" -gt 0 ] && [ -z "${TIEBREAKER_PUID:-}${TIEBREAKER_PGID:-}" ] && [ -d /config ]; then
    owner="$(stat -c '%u' /config)"
    group="$(stat -c '%g' /config)"
    if [ "$owner" != 0 ] && [ "$group" != 0 ]; then
        PUID="$owner"
        PGID="$group"
    fi
fi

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
    # "docker cp" leaves folders that belong to root and only root can read.
    mkdir -p /config/backups
    if [ -n "$(find /config/backups \( ! -user "$PUID" -o ! -group "$PGID" \) | head -n 1)" ]; then
        chown -R "$PUID:$PGID" /config/backups ||
            echo "Could not give /config/backups to $PUID:$PGID" >&2
    fi
    exec su-exec "$PUID:$PGID" python -m tiebreaker "$@"
fi

exec python -m tiebreaker "$@"
