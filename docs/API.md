# API, version 0.3.0

JSON over HTTP under `/api/v1`. The OpenAPI description is at `/api/openapi.json`.
`GET /api/health` needs no sign-in and returns `{"status": "ok", "version": "0.3.0"}`.

## Accounts and sessions

| Request | Body | Result |
|---|---|---|
| `GET /api/v1/setup` | | `{"needed": true}` while there is no account |
| `POST /api/v1/setup` | `code`, `username`, `display_name`, `password` | 201, creates the first account and signs in |
| `POST /api/v1/session` | `username`, `password` | 200, signs in |
| `GET /api/v1/session` | | `{user, csrf_token}` |
| `DELETE /api/v1/session` | | 204, signs out |
| `GET /api/v1/users` | | The people here |
| `POST /api/v1/users` | `username`, `display_name`, `password` | 201, first account only |

A username is 1 to 32 of `A-Z a-z 0-9 _ . -`; case does not matter. A password is 15 to 128
characters. The session is in the `tiebreaker_session` cookie. It ends after 30 idle days, or 180
days in all.

Sign-in allows 10 attempts per username and 30 per address in 15 minutes, and setup 10 in all.
Past that the answer is 429 `too_many_attempts` with `Retry-After` in seconds.

## The `X-Tiebreaker-CSRF` header

Every request other than `GET`, `HEAD` and `OPTIONS` must send this header.

- When signed in, its value is the `csrf_token` from setup, sign-in or `GET /api/v1/session`.
- For sign-in and setup, any non-empty value will do.

A request from another site (by `Sec-Fetch-Site` or `Origin`) is refused with 403
`cross_site_blocked`.

## Errors

A refusal is `{"detail": {"code", "message"}}`. A body or query of the wrong shape is 422 with
`detail` as a list of `{type, loc, msg}`.

## Limits on what is sent

- A request body is at most 1 MiB, or 413 `too_large`. The two import requests take 32 MiB from
  somebody signed in.
- A lone UTF-16 surrogate, or a number that is not finite, is 422 `bad_text`. `NaN`, `Infinity`,
  nesting more than 100 deep and JSON that cannot be read are 422 `bad_json`.

## Import

See [IMPORT.md](IMPORT.md).

| Request | Body | Result |
|---|---|---|
| `POST /api/v1/imports/preview` | `text` (the file) | `{digest, app_version, exported_at, counts, players, changed, likely_duplicates, long_durations, unknown_players, without_winner, ignored, odd, left_out, deleted_objects}` |
| `POST /api/v1/imports` | `text`, `digest`, `logins: {user_id: player uuid}`, `changes: [{kind, uuid}]` | 201 `{import_id, added, changed}`, or 200 with `import_id: null` when there was nothing to do |
| `GET /api/v1/imports` | | Earlier imports: when, who, counts |

Each entry of `changed` has `label` and `shown: [{field, old, new}]`, the difference in words with
names instead of ids. Each entry of `odd` has `label`.

`text` is at most 16,777,216 characters. A file that cannot be imported is 422 `not_bgstats`,
`repeated_uuid` or `repeated_id`. 409 `preview_changed`: nothing was written; preview again. 422
`bad_selection` names a change that was not offered; 422 `bad_login` a pairing that cannot be made,
such as a nameless player or one already paired with somebody else.

## Plays

| Request | Body | Result |
|---|---|---|
| `GET /api/v1/history?offset=&limit=&q=&game_id=&player_id=&place_id=&year=&expansion_id=` | | A page of plays with names in place of ids, and the total. Newest first. `q` searches names and notes |
| `GET /api/v1/plays?limit=50&before=` | | `{plays, next}`, newest day first and, within a day, latest entry first. `limit` is 1 to 200; pass `next` as `before`. A bad one is 422 `bad_cursor` |
| `POST /api/v1/plays` | `id?`, `game_id`, `place_id?`, `played_on`, `duration_minutes?`, `comments?`, `expansions?`, `winner_note?`, `players`, `sheet_version_id?`, `sheet_repeats?`, `started_at?`, `entered_at?` | 201 `{play, suggested}` |
| `GET /api/v1/plays/{id}` | | `{play, names, sheet}`, also for one in the bin. `sheet` is `null`, or `{sheet_id, name, version_id, number, is_latest, layout, expansion_bgg_ids}` |
| `PUT /api/v1/plays/{id}` | `version` and the whole play, each of `players` with `seat_id` (`null` for a new one) | `{play}`. Nothing different: 200 and no new version |
| `DELETE /api/v1/plays/{id}?version=` | | 204, into the bin |
| `GET /api/v1/bin` | | `{items: [{id, game, played_on, deleted_at, expires_at}]}` |
| `POST /api/v1/bin/{id}/restore` | | `{play}` |
| `GET /api/v1/overview` | | `{plays, games, players, places, last_played_on, version}` |

An id of a game, player, place or expansion that has since been joined into another stands for the
one kept, so that a game scored before the join can still be saved.

Each of `players` in a new play is
`{player_id, score_text?, winner?, team?, role?, start_player?, new_to_game?}`. A score is text: a
number or a sum such as `23+24-8`. If **no** player has the key `winner`, the winners suggested from
the scores and the game's rule are used, and nobody wins when there is no suggestion. If any has it,
your choice stands, several winners included. `suggested` lists positions in `players`, or is `null`.
Make `id` yourself to send a play safely twice: a known one returns the stored play with 200, and one
that has been purged from the bin is 410 `gone`. The same named person twice is 422 `repeated_player`.

**A stale change.** `version` is the one you read. If someone changed the play since, the answer is 409
`stale_version` with what is stored now and, for each field that differs, both values. Nothing is
written.

A deleted play stays in the bin for 30 days. After that it is removed, and importing the same file
again still does not bring it back.

**On a sheet.** Each of `players` may have `cells`, from address to text. An address is
`section.section repeat.line.line repeat`, each from 0. A seat with cells gets its score from them;
`score_text` is then not used. `sheet_repeats` is how often a repeating section (`"1": 3`) or line
(`"0.0.2": 2`) was used. At most 2,000 cells in a play; 422 `bad_cell` for an address the sheet does
not have, `other_game` for a sheet of another game.

**Times.** `started_at` and `entered_at` are when scoring began and when the play was saved, with a
time zone. Neither can be later than now. With both, the play has `started_at` and `finished_at`.

**Correcting.** `cells` and `sheet_repeats` left out are kept. A recorded score is worked out again
only for a seat whose cells changed.

## Score sheets

| Request | Body | Result |
|---|---|---|
| `GET /api/v1/sheets?game_id=` | | `{sheets}`, the usual one first, each with all its versions |
| `GET /api/v1/sheets/{id}` | | `{sheet}` |
| `POST /api/v1/sheets` | `id?`, `version_id?`, `game_id`, `name`, `layout`, `is_usual?` | 201 `{sheet}`. A known `id`: 200 and the stored one |
| `PATCH /api/v1/sheets/{id}` | `version`, `name?`, `is_usual: true?`, `layout?` | `{sheet}`. Another layout adds a version. 409 `stale_version` |

A layout is `{format: 1, lang, score_type, sections}`. A section is
`{kind: "group"|"round", label, max_repeat, has_subtotal, hide_label, is_extra, rows}` and a row
`{label, labels, type: "number"|"checkbox"|"radio", value, negative, repeatable, is_extra, color,
text_color, show_with_expansions, min_players, max_players, show_with_games?}`.
`show_with_expansions` holds BoardGameGeek ids and `show_with_games` ids of games here. 422
`empty_sheet` without a line, `too_large_sheet` past 300 lines or 200,000 characters.

## Uploading from a phone

`POST /api/v1/sync/additions` takes `{user_id, sent_at, entries: [{type, id, data}]}`, at most 100
entries. `type` is `game`, `player`, `place` or `play`, and `data` the body of the matching `POST`.
`user_id` must be who is signed in. `sent_at` is the phone's clock, by which its times are corrected.

Each entry is taken on its own. The reply is `{results: [{id, status, code, message, errors,
possible_duplicates}]}` with `status` `added`, `already`, `refused` or `failed`. A failed one may be
sent again. An id already taken, also of a play since deleted, is `already`.

## Two plays that may be one game

| Request | Body | Result |
|---|---|---|
| `GET /api/v1/duplicates` | | `{pairs: [{id, version, plays}]}`, each play as `GET /plays/{id}` with `recorded_by` |
| `POST /api/v1/duplicates/{id}` | `version`, `keep` (`"both"` or a play id), `other_version` | `{pair}`. Keeping one puts the other in the bin. 409 `stale_version` |

## Games, players and places

`{kind}` is `games`, `players` or `places`.

| Request | Body | Result |
|---|---|---|
| `GET /api/v1/records` | | All three, each with its number of plays and latest day, and the years that have plays |
| `POST /api/v1/{kind}` | `id?`, `name`; games also `cooperative`, `highest_wins`, `no_points`, `is_expansion`; players `user_id?` | 201, the record |
| `PATCH /api/v1/{kind}/{id}` | `version`, and what changes | 409 `stale_version` or `login_taken`; 422 `nameless` |
| `GET /api/v1/{kind}/{id}/join?into=` | | What joining would do, and `can_join` |
| `POST /api/v1/{kind}/{id}/join` | `into`, `version`, `into_version` | `{record, plays}`. 409 `same_play` or `two_logins`; 422 `nameless` |

A join cannot be undone.

## Statistics

`year` (four digits) and `place_id` narrow each of these. The rules are in
[STATISTICS.md](STATISTICS.md).

| Request | Result |
|---|---|
| `GET /api/v1/statistics` | `{plays, games, people}` |
| `GET /api/v1/statistics/games/{id}` | Times played, last played, best, average, and each person |
| `GET /api/v1/statistics/people/{id}` | Plays, wins, win rate and the games played |
| `GET /api/v1/statistics/head-to-head?a=&b=&game_id=` | Who won when both played, and `co_operative_left_out` |

## Export and backups

| Request | Result |
|---|---|
| `GET /api/v1/export/everything.json` | Every record, without passwords and sessions, as a download |
| `GET /api/v1/export/plays.csv` | One row for each person in each play, as a download |
| `GET /api/v1/backups` | How the backups stand |
| `POST /api/v1/backups` | 202, starts one. See [BACKUP.md](BACKUP.md) |

## The sync feed

`GET /api/v1/sync?since=&limit=` returns every committed change in order:
`{changes: [{seq, type, id, op, version, data}], next, has_more, remaining}`. `type` is `user`,
`game`, `player`, `place`, `sheet`, `play` or `duplicate`; `op` is `upsert` or `delete`, and a deletion has no
data. Keep `next` and pass it as `since`; leave it out to start from the beginning. `limit` is 1 to
500. 410 `resync_required` means the cursor belongs to another database: start again.
