# Tiebreaker

A self-hosted board game scorer and play tracker for one household: one container with a web app.

**Status: 0.3.0.** Score a game or record a past play, on a plain total or a
[score sheet](docs/SHEETS.md), also [without a connection](docs/OFFLINE.md); look through the history,
correct and delete, see [statistics](docs/STATISTICS.md), and
[import from BG Stats](docs/IMPORT.md). Backups are made every night. The link to
[BowerShelf](https://github.com/PassiveDesign/BowerShelf) comes later.

Offline use needs [HTTPS](docs/HTTPS.md).

## Start

With Docker Compose:

```sh
curl -fsSLO https://raw.githubusercontent.com/PassiveDesign/Tiebreaker/v0.3.0/docker-compose.yml
docker compose up -d
```

On Unraid, use [unraid/tiebreaker.xml](unraid/tiebreaker.xml).

Open port 8486. The first account is made with a one-time code from the log, and that person adds
the others under Settings:

```sh
docker logs tiebreaker
```

A password is 15 characters or more.

## Settings

All are optional, as environment variables or in `.env` beside `docker-compose.yml`
(see [.env.example](.env.example)).

| Name | Default | Meaning |
|---|---|---|
| `TIEBREAKER_PORT` | `8486` | The port |
| `TIEBREAKER_PUID`, `TIEBREAKER_PGID` | `1000` | Who the server runs as. Not 0 |
| `TIEBREAKER_TZ` | `UTC` | Time zone, such as `Australia/Sydney` |
| `TIEBREAKER_TRUSTED_PROXIES` | none | Your reverse proxy; see [docs/HTTPS.md](docs/HTTPS.md) |

`TIEBREAKER_BOWERSHELF_URL` and `TIEBREAKER_BOWERSHELF_KEY` are read from 0.5.0.

## Your data

Everything is in the `/config` volume. It must be on a local disk: SQLite is not safe on a network
share or on Unraid's `/mnt/user`.

**Backups** are made every night into `/config/backups`, and the newest 14 are kept. That is the same
disk as the data: copy them elsewhere. [docs/BACKUP.md](docs/BACKUP.md) says how, and how to restore.

**Export**, under Settings, gives everything as JSON or the plays as CSV.

## Upgrading

Put the new version in the image line of `docker-compose.yml`, then:

```sh
docker compose pull
docker compose up -d
```

A backup is made before the database is upgraded. To go back to the older version, restore it with
`before-upgrade` in place of `latest` ([docs/BACKUP.md](docs/BACKUP.md)), then start the older image.

## Copied from BowerShelf

[BowerShelf](https://github.com/PassiveDesign/BowerShelf) 1.5.0 is MIT licensed and by the same
owner. These were copied from it and then changed as needed:

- Server: `__main__.py`, `app.py`, `config.py`, `clock.py`, `ids.py`, `errors.py`, `running.py`,
  `healthcheck.py`, `db.py`, `migrate.py`, `recorder.py`, `security/`, `api/accounts.py`,
  `api/sync.py`, `api/health.py`.
- Web: `src/kit/` (Bedrock UI, unchanged), `src/router.ts`, `src/theme.ts`, `src/session.tsx`,
  `src/api/client.ts`, `src/app.tsx`, `src/app.css`, `src/main.tsx`, `src/forms/`, `src/parts/`,
  `src/screens/Setup.tsx`, `SignIn.tsx`, `Settings.tsx`, `index.html`, the manifest, the build
  settings and package lock, `public/third-party.txt`, their tests, and `e2e/axe.ts`.
- Tooling: `scripts/hygiene.py`, `scripts/make_icons.py`, `scripts/ci/`, the workflow,
  `Dockerfile`, `docker/entrypoint.sh`, `docker-compose.yml`, the Unraid template, and the tests
  of all of the above.
- Added in 0.2.0: `backups.py`, `restore.py`, `export.py` and their API modules and tests;
  `web/src/lib/pages.ts`, `parts/VirtualList.tsx`, `Dialog.tsx`, `useModal.ts`, `Confirm.tsx`,
  `Toast.tsx`, `Backups.tsx`, `api/load.ts`, `forms/useSave.ts` and their tests;
  `docs/BACKUP.md`, `scripts/ci/restore_check.sh`, `household.py` and `doc_block.py`.

- Added in 0.3.0: `web/src/local/` (`db`, `feed`, `link`, `reach`, `queue`, `sync`, `copy`, `add`,
  and the shape of `snapshot`), the offline parts of `api/client.ts`, `api/load.ts` and
  `session.tsx`, `parts/SyncBanner.tsx`, `ServerButton.tsx`, `screens/Waiting.tsx`,
  `worker/sw.js`, `worker.ts` and its part of `vite.config.ts`, `api/additions.py`,
  `e2e/line.ts`, `offline.ts` and `updating.ts`, and the tests `store`, `queue`, `sync`, `reach`,
  `start` (BowerShelf's `session`), `worker`, `replica`, `tests/replica.py` and `test_replica.py`.

## Licence

MIT, see [LICENSE](LICENSE). Notices of what the web app includes are at `/third-party.txt`.

Not affiliated with BG Stats or BoardGameGeek.
