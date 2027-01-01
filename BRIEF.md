# BRIEF TIEBREAKER · Board game scorer and play tracker for one household

**KIND:** BUILD
**STATUS:** Approved by the owner on 2027-01-01 ("Do it").
**REQ (owner, verbatim):** "Plan out a new app that integrates with BowerShelf. We'll run it as an installable web app. It will be a boardgame
scorer and play tracker. Similar to BGstats that I have been using. It will need to import my plays from a BGstats json."

## Role and mission

Build Tiebreaker: one container and an installable web app that scores board games at the table and keeps every play. Think "BG Stats, crossed with a
shared score pad, for two people in one house". It replaces BG Stats, so the owner's whole history has to arrive intact.

It must do three things well: score a game without getting in its way, answer "who usually wins this?", and never lose a play.

## For the orchestrator: how to route this

Six units, TB-1 to TB-6. Each is one normal chain (research, planner [gate 1], coder [gate 2], close-out) in `/mnt/code/tiebreaker`. Titles read
`RESEARCH · TB-n · …`, `PLAN · TB-n · …`, `BUILD · TB-n · …`, `CLOSE-OUT · TB-n · …`.

1. From this card create the four TB-1 cards only.
2. When a close-out is DONE, first create the next unit's four cards, its research card parented on that close-out, then complete the close-out. If
   it is BLOCKED, create nothing.
3. **Owner checkpoint: never create TB-4 from the TB-3 close-out.** Finish with "waiting for the owner to try v0.3.0".
4. **TB-5 needs BowerShelf v1.6.0** (brief BS-12, app keys). If that is not released when TB-4 closes, finish with "waiting for BowerShelf v1.6.0".
5. Every card names its unit, tells the seat to read this file in full, and quotes that unit's acceptance unchanged. Close-out cards give this card's ID.
6. Plans are `plan-tb-n.md`, research `research/tb-n.md`. Both stay untracked.
7. **Who decides.** The planner decides libraries, API names, tables and layout where this brief is silent, and records why. Permissive licences (MIT,
   MIT-0, MIT-CMU, BSD, Apache, ISC, PSF, zlib and similar), unmodified MPL, and OFL fonts need no approval, bundled libraries included. Ship their
   notices. Any other licence, a paid service, or a change to a decision, scope or acceptance needs the owner.
8. **Who pushes.** The coder pushes `tb-n` and gets CI green. Code-review fast-forwards `main`, pushes the version tag, confirms CI and the published
   image, and approves with the digest. The orchestrator pushes nothing.

`LOCAL-ENV.md` holds the owner's facts and where the real export is. It is never committed, and nor is anything read from that export.

## Decisions already made (do not reopen)

| # | Decision |
|---|---|
| 1 | Its own app and database, linked to BowerShelf. It works fully when BowerShelf is down or not set up |
| 2 | Two people, each with a login, can score the same game live on their own phones. Guests are names on a play, never logins |
| 3 | Offline: score new games and browse all history and statistics. Changing or deleting an uploaded play needs the server |
| 4 | People build a game's score sheet once and reuse it. Sheets found in a BG Stats export become reusable. A plain total always works |
| 5 | BowerShelf is told of new plays, and of old ones that fit, after the owner has seen the list |
| 6 | No posting to BoardGameGeek in 1.0. It comes later, so keep what it will need |
| 7 | Core statistics in 1.0. Charts, streaks, milestones and a year in review come later |
| 8 | Name: Tiebreaker. Repo `PassiveDesign/Tiebreaker`, public, MIT. Names in code, image and container: `tiebreaker` |

## Verified facts (2027-01-01)

| Subject | Facts |
|---|---|
| BG Stats export | One JSON object: `tags`, `groups`, `players`, `locations`, `games`, `plays`, `challenges`, `deletedObjects`, `userInfo`. Read from app version 6.21.1. A long history can be over 1 MiB |
| Links | Objects have an `id`, valid inside one file only, and a `uuid`. Plays use `gameRefId`, `locationRefId` and `playerScores[].playerRefId`. `userInfo.meRefId` is the exporter |
| Games | `name`, `bggId`, `bggName`, `bggYear`, `cooperative`, `highestWins`, `noPoints`, `usesTeams`, `isBaseGame`, `isExpansion`, player counts, times, `urlImage`, `urlThumb`, `copies`, `tags` |
| Plays | `playDate`, `entryDate`, `modificationDate` (`YYYY-MM-DD HH:MM:SS`), `durationMin`, `board`, `rounds`, `comments`, `ignored`, `manualWinner`, `usesTeams`, `scoringSetting`, `bggId` (BoardGameGeek's play id, 0 when none), `importPlayId`, `expansionPlays[]` (`gameRefId`, `bggId`), `tags` |
| Player entries | `score` (text or null), `winner`, `rank`, `newPlayer`, `startPlayer`, `seatOrder`, `startPosition`, `role`, `team`, `teamRole`, `anonymousName` |
| `scoresheet` | JSON **inside a string**, and the string `"null"` when there is none. `groups[]` and `rounds[]` hold `rows[]`; a row has `label`, `negative`, `repeatable`, `repetition`, `isExtra`, `color`, `textColor`, `showWithExpansions`, `minPlayerCount`, `maxPlayerCount`, `type` (absent, `checkbox` or `radio`), `value`, and `scores` keyed by player uuid |
| `scoringSetting` | Values 0, 1, 2, 3, 6 and 9 occur. Their meaning is not documented: research works it out from the games and winners, and the importer never relies on a guess |
| BowerShelf 1.5.0 | `docs/API.md` in its public repo. Board games have `details.bgg_id` and `details.expansion_of`. A play is `{id, title_id, played_on, user_ids}`, needs a title that is or was owned, and at least one household member. `POST /api/v1/sync/additions` takes up to 100 and can be sent again safely |
| BoardGameGeek | Its API needs a registered application and only reads. **Not used in 1.0.** Do not load pictures from its address: BoardGameGeek asks people not to |
| Browser | Offline pages need HTTPS or `localhost`. The owner uses Firefox on Android, so nothing may depend on a Chrome-only feature |
| Build host | Python 3.13, Node 20.19, no Docker, no browser. Container and browser tests run in GitHub Actions |
| Similar projects | `mregni/BoardGameTracker` and `TommyTheHuman/MeepleStats` are MIT and may be read for ideas. `Gravender/boardgames` and `codatory/scorekeeper` state no licence: do not copy them |

## Hard problems, and the required answer

1. **Recorded winners are facts.** Import keeps every winner as recorded, even when it is not the best score. For a new play the app suggests the winner
   from the scores and the game's rule (highest, lowest, co-operative, no points) and a person can overrule it, with an optional note such as "more coins".
   Several winners are allowed.
2. **Scores are text first.** An old score can be empty, `0`, a sum such as `23+24-8`, or end in `+`. Keep the text and a calculated total. Empty is "no
   score", never 0. Parse sums with a small parser, never by running them as code.
3. **Import is a preview, then a choice.** The preview changes nothing. It counts what is new, already here, changed and odd, and lists likely duplicates,
   durations over 24 hours, unknown players, plays without a winner and plays marked ignored. The person says which player is which login. Objects are
   matched by `uuid`, so importing the same or a later file doubles nothing. Changes are offered for approval. `deletedObjects` are only reported. **An
   import never deletes.** It all happens or none of it does.
4. **Order within a day.** Many plays carry a placeholder time such as 10:00. Show the day, and order plays within it by `entryDate`.
5. **Live scoring.** The server orders the entries and each player's score, or sheet cell, is stored on its own. Two people filling in different cells never
   disturb each other. For the same cell the latest entry wins and the app shows who changed it and what it was. Either person can score everybody.
6. **A dropped connection in mid-game.** Each phone keeps going with what it has, and entries are combined on return by rule 5. "Latest" means when it was
   typed, corrected for a wrong phone clock. Nobody has to choose a mode. If one phone finished the game meanwhile, late entries from the other are
   shown as proposed corrections and never applied silently.
7. **Nothing is lost.** A game in progress survives closing the app, a dead battery and an update. IDs are made on the phone, so sending twice adds once.
   The queue is cleared only when the server confirms each entry. A failed or empty download keeps the previous copy.
8. **The same game scored twice.** Two offline phones may each record one game. Keep both, flag the pair, let a person choose. Never merge alone.
9. **Score sheets change, old plays do not.** A play keeps the sheet as it was when played. Editing a sheet affects later plays only.
10. **BowerShelf is never in the way.** Scoring, history and statistics never wait for it. An unreachable BowerShelf never uses up a play's tries:
    plays wait and are tried again more slowly, at least every six hours. Settings shows waiting, sent, refused (and why) and "does not fit".

## Functional scope

**Scoring**
- Pick a game (recent first, search), players, place and expansions. Suggest the players and place of the last play. Add a game, guest or place on the spot.
- Large buttons for a total, or the game's sheet. Running totals and who leads, which can be hidden. Start player, a new-to-this-game mark, teams, roles, notes.
- An optional timer that can be paused and corrected. The screen stays on while scoring where the browser allows it.
- "Record a past play" skips the live part. "Play again" starts with the same game and people.

**Score sheets**
- Build a sheet on a phone: lines with a name, colour and sign; lines that are ticked or chosen for a fixed value; groups; rounds that repeat; lines only for
  certain expansions or player counts. Copy a sheet to another game. Several sheets per game, one of them the usual one.
- The importer turns each layout it finds into a reusable sheet. Old filled-in sheets open as they were. Labels use the export's language setting.

**History**
- Every play: day, game, people, scores, winner, place, time taken, expansions, notes, sheet. Search, and filter by game, person, place, year and expansion.
- Correct or delete a play while connected. Delete goes to a bin for 30 days and can be undone. A change against an old version is refused and shows both.
- Games, players and places can be renamed and joined together, with the effect shown first.

**Statistics**
- Per game: times played, last played, win rate per person, best and average score. Per person: plays, wins, win rate, most-played games.
- Head-to-head between any two people, overall or for one game. Everything can be filtered by year and place.
- **Definitions, shown in the app:** a play marked ignored counts nowhere. A play without a recorded winner counts as played but not in a win rate. Shared
  wins count for each winner. In a co-operative game everybody wins or loses; head-to-head leaves those out and says so. Averages use only
  plays with a score. "Best" is the lowest in games where the lowest wins. Nameless players count towards the number of players only.

**BowerShelf link (optional; an address and an app key in the environment)**
- Reads board games, people and covers, and refreshes on a schedule and from a button. Matched by BoardGameGeek id. A game without one is offered by name
  for a person to confirm. Two titles with one id are shown for a choice. Games BowerShelf does not know stay in Tiebreaker only.
- A person pairs each Tiebreaker login with a BowerShelf person once.
- New plays that fit are sent by themselves. Old plays are first listed with counts, including what does not fit and why, and sent after approval.
- BowerShelf may already hold a play of that game on that day. Show those and ask, rather than add a second.
- Correcting or deleting a play changes only the BowerShelf play Tiebreaker made. A BowerShelf play somebody changed there is reported, not overwritten.
- Turning the link off deletes nothing on either side.

**Accounts and admin**
- The first account is made with a one-time code from the container log; that person adds the second. Nothing limits it to two.
- Nightly backup into `/config/backups`, 14 kept, with a tested restore. Export everything as JSON, and plays as CSV.
- For a later BoardGameGeek push: games keep `bggId`, plays keep BoardGameGeek's play id, and a play never posted can be told apart. Build nothing else for it.

## Design and data

- Python 3.12, FastAPI, SQLite in WAL mode, numbered SQL migrations. TypeScript, React, Vite, IndexedDB. One image serves both. BowerShelf is MIT and the same
  owner's: copy its patterns and code for accounts, sessions, cross-site protection, sync feed, offline queue, backups, CI and hygiene check. Say what was copied.
- Live updates go through a reverse proxy. Choose the simplest transport that works there, and fall back to asking at short intervals.
- Tables: users, sessions, games, players, places, plays, play_players, score_entries, sheets, sheet_versions, expansions used, imports, outbox, changes, history.
- Passwords use Argon2id. Cookies are `HttpOnly`, `SameSite=Lax`, and `Secure` behind HTTPS. Sign-in is rate-limited. The BowerShelf key stays on the server and is never shown or logged.
- **Look:** Bedrock UI, vendored as BowerShelf does, following its `GUIDE.md`. Its own accent: not blue, gold or teal, which other apps use. Its icon must not be mistaken
  for BowerShelf's. Light and dark. Scoring is used one-handed at arm's length, so numbers and buttons there are large.

## Packaging

- One container `tiebreaker`, port 8486, volume `/config`, running as `TIEBREAKER_PUID`/`_PGID`, not root. Health at `GET /api/health`, with the version.
- `TIEBREAKER_PORT`, `_PUID`, `_PGID`, `_TZ`, `_TRUSTED_PROXIES`, `_BOWERSHELF_URL`, `_BOWERSHELF_KEY`. `docker-compose.yml`, `.env.example`, `unraid/tiebreaker.xml`.
- README, `docs/HTTPS.md`, `docs/IMPORT.md`, `docs/API.md`, backup and restore, upgrade. Every shell block works when pasted on its own.

## Units and acceptance

"CI green" means: `git status --porcelain=v1` is empty, and
`gh run list --workflow ci.yml --commit "$(git rev-parse HEAD)" --json conclusion --jq '.[0].conclusion'` prints `success`. CI runs lint, format, strict types, server and web tests,
Playwright in **Chromium and Firefox** at 390 and 1280 px against the built container, accessibility checks, and the hygiene check. Each unit uploads light and dark screenshots.

### TB-1 · Foundation and import → v0.1.0
1. CI green. The container starts, is healthy and runs as the configured user. Another site cannot trigger a change; sign-in is rate-limited.
2. Tests on invented exports prove hard problems 1 to 4, with: a sum, a trailing `+`, an empty score, a shared win, a lowest-wins game, a co-operative loss, an ignored play, teams, two
   nameless players in one play, a game listed as its own expansion, a sheet string `"null"`, a sheet whose player uuids match nobody, a duration of 300 hours, and a file over 1 MiB.
3. The same file twice adds nothing. A later file adds only what is new. An import stopped half-way leaves the database unchanged.
4. `scripts/check_export.py <file>` runs the importer on a temporary database and prints counts only, never a name. The coder runs it on the real file; the output equals the table
   in `LOCAL-ENV.md`. Only "matches" or "does not match" is written in public places.

### TB-2 · Web app: history, scoring with totals, statistics → v0.2.0
1. CI green, with browser tests for: import with preview; score a game with two people and a guest; overrule the winner; record a past play; correct, delete and undo; a refused stale change.
2. Every statistic is checked against hand-worked results on one invented history that includes each case in the definitions.
3. With 5,000 plays, history scrolls smoothly, and a statistics page answers within 300 ms on the CI runner.

### TB-3 · Offline and score sheets → v0.3.0, then the owner checkpoint
1. CI green. Browser tests lose the connection **while the app is open, without a reload**, then: browse history and statistics, score a game with a new guest, close, reopen, reconnect,
   and find it once on the server. The app opens offline with an expired session.
2. Offline statistics equal the server's on one shared set of cases.
3. Tests prove hard problems 7, 8 and 9. A sheet is built at 390 px and used. Every layout feature in the facts table is imported, shown and reused.
4. Close-out: "waiting for the owner to try v0.3.0", with what no test proved on a real phone.

### TB-4 · Two phones, one game → v0.4.0
1. CI green. Tests with two browsers prove hard problems 5 and 6: different cells at once; the same cell; one phone offline for ten minutes; both offline; a clock one hour wrong; one
   finishing while the other is away; the server restarted in mid-game.
2. An entry shows on the other phone within two seconds on the CI runner, and within ten seconds on the fallback.
3. One phone alone works exactly as in v0.3.0.

### TB-5 · BowerShelf link → v0.5.0
1. CI green, with tests against the published BowerShelf 1.6.0 image: matching, pairing people, new plays, approved old plays in batches, correction, deletion, and a play already there.
2. With a fake clock, BowerShelf is away for three days and comes back: every play arrives once, none is given up, and the number of calls is reported.
3. Without an address and key the app shows no trace of BowerShelf and everything else works.

### TB-6 · Hardening → v1.0.0
1. CI green. A v0.3.0 database upgrades with every record kept. A backup restores into an empty container with equal counts.
2. No serious or critical accessibility finding. Everything works by keyboard. No sideways scrolling at 320 px or with large text.
3. Documents complete, changelog, tag `v1.0.0`, image public, digest and size reported.

## Live verification (the owner and the default profile, not the team)

Deploy v0.3.0, v0.5.0 and v1.0.0. Set up HTTPS. Import the real export and compare the counts. Install on both phones, score a real game offline, then one on two phones.

## Out of scope

Posting to or reading from BoardGameGeek or BG Stats; charts, streaks, milestones, year in review; ready-made score sheets; guests on their own phones; changing old plays offline; photos;
BG Stats tags, groups and challenges (the preview says they are left out); tournaments; an Android app; iOS testing; more than one household; deploying; proxy, DNS or network changes.

## Open decisions (defaults chosen; flag, don't stall)

1. Pictures: BowerShelf's cover through Tiebreaker's server when linked, otherwise a tile with the game's name.
2. BG Stats tags are not imported, except that a play tagged as digital is marked "played online".
3. Ignored plays are imported, shown as ignored, and can be un-ignored.
4. A game in progress is visible to both people at once; starting a second game at the same time is allowed.
5. Sheets from an export live in the owner's database only. Their layouts come from BG Stats and never go into the repo or its tests.

## Engineering rules

- MIT `LICENSE` from the first commit. No code from projects without a permissive licence. Pin dependencies, and pin Actions by commit. One change per commit.
- Fixtures are invented (`Player One`, `Example Game`, `example.test`). The real export holds people's names and an email address: nothing from it goes into the repo, tests, commits, issues,
  logs, screenshots or cards.
- The hygiene check rejects private addresses, home paths, key blocks and inline tokens. Also run the grep in `LOCAL-ENV.md` before each push.
- No Docker and no browser on the build host. Block with the exact error if `gh auth status` fails.

## Reporting back

Per unit: what changed, acceptance output, CI run URLs and attempts, test counts, tag, image digest, what was copied from BowerShelf, and everything not proven. Never report phone behaviour as proven from CI.
