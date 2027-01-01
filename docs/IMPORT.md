# Importing from BG Stats

## Make the export

In BG Stats, open the settings, then the export and backup page, and export a backup file. It is
one `.json` file. It holds people's names and your email address, so keep it somewhere private.

## Preview, then choose

In 0.1.0 the import is done over the API ([API.md](API.md)); its screens follow in 0.2.0. It has
two steps.

1. **The preview** changes nothing. It says what is new, already here, changed, or deleted here,
   and lists what is worth a look.
2. **The import** takes the same file again, with what you chose: which player is which login, and
   which of the offered changes to make. It all happens, or none of it does. If the file or the
   records changed since the preview, it is refused: look again.

Objects are matched by BG Stats's own identifiers, so the same file twice adds nothing, and a later
file adds only what is new. A change in the file is offered, never made by itself.

**An import never deletes.** Something missing from a later file stays. Things BG Stats records as
deleted are only counted. Something you deleted here is not brought back.

## The lists of the preview

| List | What is in it |
|---|---|
| `counts` | Games, players, places and plays by state |
| `players` | Each player, their number of plays, whether they made the export, and their login |
| `changed` | Each difference, old and new, and whether it was also edited here |
| `likely_duplicates` | Two plays of a game on one day with the same people and scores. Both are kept |
| `long_durations` | Plays recorded as longer than a day. Kept as recorded |
| `unknown_players` | Seats of nameless players, or of nobody the file knows |
| `without_winner` | Plays nobody is marked as winning, and whether the game is co-operative |
| `ignored` | Plays marked to be ignored. Imported, and still marked |
| `odd` | Anything else: a value that cannot be read, a reference to nothing, a sheet that disagrees |
| `left_out` | How many tags, groups and challenges the file has |
| `deleted_objects` | What the file records as deleted, and how much of it is here |

A play with no usable date, game or identifier is not imported. It is counted as `unusable`.

## What arrives

- Games, players, places, and plays with their expansions, notes, times, teams and roles.
- Every winner as recorded, also where it is not the best score.
- Every score as written, with a total where it is a number or a sum. An empty score is no score.
- Score sheets: each layout becomes a sheet of its game, and filled-in sheets keep their cells.
- A play tagged as digital is marked as played online.

**Kept but not shown:** each play as the file had it, so that a later version can read more of it.

**Left out:** tags other than digital, groups, challenges, copies of games, ratings and pictures.
Your email address and user name are never stored.

## Checking a file

From a copy of this repository, this imports a file into a database that is thrown away and prints
counts and the first and last day, and no names:

```sh
uv run --locked python scripts/check_export.py BGStatsExport.json
```

For the BowerShelf figure it takes the household to be the person who made the export and whoever
played with them most, and counts a game as owned when a copy is owned now. `--people 1,2` names
the two by their numbers in the file.
