-- How often a repeating section or line was used: {"1": 3, "0.0.2": 2}. NULL: as the cells show.
ALTER TABLE plays ADD COLUMN sheet_repeats TEXT CHECK (sheet_repeats IS NULL OR json_valid(sheet_repeats));
-- When the phone began and finished scoring, in UTC, corrected for its clock. NULL: not scored live.
ALTER TABLE plays ADD COLUMN started_at TEXT;
ALTER TABLE plays ADD COLUMN finished_at TEXT;

-- Two plays that may be one game. No REFERENCES: a purged play leaves its flag behind, unlisted.
CREATE TABLE duplicates (
  id TEXT PRIMARY KEY,
  first_id TEXT NOT NULL, second_id TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'both', 'one')),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE (first_id, second_id), CHECK (first_id < second_id)
) STRICT;
CREATE INDEX duplicates_second ON duplicates(second_id);
CREATE INDEX sheets_game ON sheets(game_id);
