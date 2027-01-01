# Backup and restore

## What is backed up, and when

Tiebreaker backs itself up every night at 03:30 (in `TIEBREAKER_TZ`), while it runs. A night that was
missed, because the server was off, is made up within a minute of the next start. It also makes one before
an upgrade changes the database, and does not start if that fails. **Back up now** under Settings makes one
at any time.

A backup holds the database: every game, player, place and play, and the accounts with their passwords.
Each one is checked before it counts, and one that did not finish is never listed.

The newest 14 are kept, of all kinds together. So pressing **Back up now** 14 times replaces two weeks of
nights.

**`/config/backups` is on the same disk as your data, so a dead disk takes both.** Copy it somewhere else.

The backups are not encrypted, and they hold the accounts. Only the user Tiebreaker runs as can read them.

Settings shows the last good backup and any failure. Home says when the last one failed or is more than two
days old.

## Copying the backups elsewhere

The commands on this page are for a container called `tiebreaker`, which is what `docker-compose.yml` and
the Unraid template call it. `docker ps` shows the name of yours.

Into the folder you are in:

<!-- check: copy-out -->
```sh
mkdir -p tiebreaker-backups && docker cp tiebreaker:/config/backups/. tiebreaker-backups/
```

On Unraid, give a folder on the array, because the terminal's own folder there is kept in memory:

<!-- check: copy-out-unraid -->
```sh
mkdir -p /mnt/user/backups/tiebreaker && docker cp tiebreaker:/config/backups/. /mnt/user/backups/tiebreaker/
```

## Keeping them on another disk

Mount a folder of another disk on `/config/backups`. On Unraid: edit the container, **Add another Path**,
container path `/config/backups`. With Compose: add a line to `volumes`. The folder must belong to the user
Tiebreaker runs as; the container sets that when it starts, where the file system allows it. A folder on
the Unraid array cannot be written while the array is stopped.

## Seeing the list

<!-- check: list -->
```sh
docker run --rm --volumes-from tiebreaker "$(docker inspect -f '{{.Image}}' tiebreaker)" backups
```

Newest first: name, time (UTC), size, plays and games. Damaged ones are listed after them.

## Restoring

This stops Tiebreaker, restores the newest good backup and starts it again:

<!-- check: restore -->
```sh
docker stop tiebreaker && docker run --rm --volumes-from tiebreaker "$(docker inspect -f '{{.Image}}' tiebreaker)" restore latest && docker start tiebreaker
```

Any other backup: put its name in place of `latest`. `before-upgrade` is the one made before the last
upgrade.

The backup is checked in full first. If the restore fails, the container stays stopped and the message says
that nothing was changed; `docker start tiebreaker` goes on with the old data. A restore that was cut off
half-way is finished by running it again: until then Tiebreaker does not start.

## Restoring onto a new machine

Install Tiebreaker, start it once, copy your folder of backups back, and restore with the command above.
To copy the folder back, from where `tiebreaker-backups` is:

<!-- check: copy-back -->
```sh
docker cp tiebreaker-backups/. tiebreaker:/config/backups/
```

## What comes back, and what does not

- Everything as it was when the backup was made. What was added since is lost.
- Everyone has to sign in again, with the password they had then.
- A game still being scored is kept on the phone, and can be saved after the restore.
- The data from before the restore stays in `/config/before-restore-…`. Remove that folder when you are
  satisfied.

The JSON and CSV files under **Settings → Export** are for reading elsewhere. Tiebreaker cannot restore
from them.
