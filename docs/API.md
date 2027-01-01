# API, version 0.1.0

JSON over HTTP under `/api/v1`. The OpenAPI description is at `/api/openapi.json`.
`GET /api/health` needs no sign-in and returns `{"status": "ok", "version": "0.1.0"}`.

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

`text` is at most 16,777,216 characters. A file that cannot be imported is 422 `not_bgstats`,
`repeated_uuid` or `repeated_id`. 409 `preview_changed`: nothing was written; preview again. 422
`bad_selection` names a change that was not offered; 422 `bad_login` a pairing that cannot be made,
such as a nameless player or one already paired with somebody else.

## Plays

| Request | Body | Result |
|---|---|---|
| `GET /api/v1/plays?limit=50&before=` | | `{plays, next}`, newest day first and, within a day, latest entry first. `limit` is 1 to 200; pass `next` as `before` |
| `POST /api/v1/plays` | `id?`, `game_id`, `place_id?`, `played_on`, `duration_minutes?`, `comments?`, `expansions?`, `winner_note?`, `players` | 201 `{play, suggested}` |
| `GET /api/v1/overview` | | `{plays, games, players, places, last_played_on, version}` |

Each of `players` is `{player_id, score_text?, winner?, team?, role?, start_player?, new_to_game?}`.
A score is text: a number or a sum such as `23+24-8`. If **no** player has the key `winner`, the
winners suggested from the scores and the game's rule are used, and nobody wins when there is no
suggestion. If any has it, your choice stands, several winners included. `suggested` lists
positions in `players`, or is `null`. Make `id` yourself to send a play safely twice: a known one
returns the stored play with 200.

## The sync feed

`GET /api/v1/sync?since=&limit=` returns every committed change in order:
`{changes: [{seq, type, id, op, version, data}], next, has_more, remaining}`. `type` is `user`,
`game`, `player`, `place`, `sheet` or `play`; `op` is `upsert` or `delete`, and a deletion has no
data. Keep `next` and pass it as `since`; leave it out to start from the beginning. `limit` is 1 to
500. 410 `resync_required` means the cursor belongs to another database: start again.
