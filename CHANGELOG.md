# Changelog

## 0.3.0

Offline use and score sheets.

- The app opens and works without a connection, also when the session has ended: history,
  statistics, scoring and recording, with new games, guests, places and expansions. What is recorded
  is uploaded once when the server is in reach.
- Score sheets: build, change and copy them; imported ones are shown and can be used. A play keeps
  the version it was scored with.
- Two plays that may be one game are both kept until a person chooses.
- Games in progress move from the browser's small storage into its database.

Offline use needs HTTPS. The first start upgrades the database, after making a backup. 0.2.0 cannot
open it afterwards.

## 0.2.0

The web app.

- History with search and filters, one play in full, correcting it, and a bin that keeps deleted
  plays for 30 days. A change made from an old copy is refused and shows both values.
- Scoring a game at the table: a number pad that adds sums, totals and the lead, a timer, and a
  suggested winner you can overrule. Recording a past play.
- Statistics for games and people, and head-to-head, with their definitions.
- The import, with its preview, on screen. Renaming and joining games, players and places.
- A nightly backup into `/config/backups`, 14 kept, and a restore command. Export of everything as
  JSON and of the plays as CSV.

The first start upgrades the database, after making a backup. 0.1.0 cannot open it afterwards.

## 0.1.0

The foundation and the import.

- One container, port 8486, data in `/config`, running as a user you choose.
- Accounts with a one-time setup code, protection against requests from other sites, and a limit
  on sign-in attempts.
- A BG Stats export can be imported over the API: a preview that changes nothing, then all of it or
  nothing. Importing again adds only what is new, and an import never deletes.
- History, new plays with a suggested winner, and counts over the API.
- A small web app: first account, sign-in, Home with counts, Settings.
- `scripts/check_export.py` prints the counts of an export without any name.

No backups yet, and no screens for importing or history.
