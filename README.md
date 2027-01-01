# Tiebreaker

A self-hosted board game scorer and play tracker for one household: one container with a web app.

**Status: 0.1.0, the foundation.** Accounts work, and a BG Stats export can be imported over the
API ([docs/IMPORT.md](docs/IMPORT.md), [docs/API.md](docs/API.md)). The screens for importing and
for the history follow in 0.2.0. Scoring, offline use and the link to
[BowerShelf](https://github.com/PassiveDesign/BowerShelf) come later.

## Start

With Docker Compose:

```sh
curl -fsSLO https://raw.githubusercontent.com/PassiveDesign/Tiebreaker/v0.1.0/docker-compose.yml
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

**This version makes no backups.** To keep a copy, stop the container and copy the folder:

```sh
docker compose stop
cp -a config "config-copy-$(date +%F)"
docker compose start
```

## Upgrading

Take a copy as above, put the new version in the image line of `docker-compose.yml`, then:

```sh
docker compose pull
docker compose up -d
```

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

## Licence

MIT, see [LICENSE](LICENSE). Notices of what the web app includes are at `/third-party.txt`.

Not affiliated with BG Stats or BoardGameGeek.
