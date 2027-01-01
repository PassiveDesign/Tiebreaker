CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
INSERT INTO meta VALUES ('feed_id', lower(hex(randomblob(16))));

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL COLLATE NOCASE UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1)),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL
) STRICT;

CREATE TABLE games (
  id TEXT PRIMARY KEY, name TEXT NOT NULL,
  bgg_id INTEGER CHECK (bgg_id > 0), bgg_name TEXT, bgg_year INTEGER,
  cooperative INTEGER NOT NULL DEFAULT 0 CHECK (cooperative IN (0, 1)),
  highest_wins INTEGER NOT NULL DEFAULT 1 CHECK (highest_wins IN (0, 1)),
  no_points INTEGER NOT NULL DEFAULT 0 CHECK (no_points IN (0, 1)),
  uses_teams INTEGER NOT NULL DEFAULT 0 CHECK (uses_teams IN (0, 1)),
  is_base_game INTEGER NOT NULL DEFAULT 1 CHECK (is_base_game IN (0, 1)),
  is_expansion INTEGER NOT NULL DEFAULT 0 CHECK (is_expansion IN (0, 1)),
  min_players INTEGER, max_players INTEGER, min_minutes INTEGER, max_minutes INTEGER,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;
CREATE INDEX games_bgg ON games(bgg_id) WHERE bgg_id IS NOT NULL;

CREATE TABLE players (
  id TEXT PRIMARY KEY, name TEXT NOT NULL,
  is_anonymous INTEGER NOT NULL DEFAULT 0 CHECK (is_anonymous IN (0, 1)),
  user_id TEXT UNIQUE REFERENCES users(id),      -- NULL for a guest
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT,
  CHECK (is_anonymous = 0 OR user_id IS NULL)
) STRICT;

CREATE TABLE places (
  id TEXT PRIMARY KEY, name TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

CREATE TABLE sheets (
  id TEXT PRIMARY KEY, game_id TEXT NOT NULL REFERENCES games(id),
  name TEXT NOT NULL,
  is_usual INTEGER NOT NULL DEFAULT 0 CHECK (is_usual IN (0, 1)),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;
CREATE UNIQUE INDEX sheets_usual ON sheets(game_id) WHERE is_usual = 1 AND deleted_at IS NULL;

-- Never updated: an edited sheet gets another row, and a play keeps the one it was played with.
CREATE TABLE sheet_versions (
  id TEXT PRIMARY KEY, sheet_id TEXT NOT NULL REFERENCES sheets(id),
  number INTEGER NOT NULL,
  layout TEXT NOT NULL CHECK (json_valid(layout)), layout_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (sheet_id, number)
) STRICT;

CREATE TABLE plays (
  id TEXT PRIMARY KEY,
  game_id TEXT NOT NULL REFERENCES games(id),
  place_id TEXT REFERENCES places(id),
  sheet_version_id TEXT REFERENCES sheet_versions(id),
  played_on TEXT NOT NULL,                       -- YYYY-MM-DD, the day as written
  played_at TEXT,                                -- the full text; its time may be a placeholder
  entered_at TEXT,                               -- orders plays within a day
  duration_minutes INTEGER CHECK (duration_minutes > 0),
  rounds INTEGER, board TEXT, comments TEXT,
  ignored INTEGER NOT NULL DEFAULT 0 CHECK (ignored IN (0, 1)),
  manual_winner INTEGER NOT NULL DEFAULT 0 CHECK (manual_winner IN (0, 1)),
  uses_teams INTEGER NOT NULL DEFAULT 0 CHECK (uses_teams IN (0, 1)),
  online INTEGER NOT NULL DEFAULT 0 CHECK (online IN (0, 1)),
  scoring_setting INTEGER,                       -- BG Stats's own number, never interpreted
  winner_note TEXT,
  bgg_play_id INTEGER CHECK (bgg_play_id > 0),   -- NULL: never posted to BoardGameGeek
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;
CREATE INDEX plays_order ON plays(played_on, entered_at, id) WHERE deleted_at IS NULL;
CREATE INDEX plays_game ON plays(game_id) WHERE deleted_at IS NULL;

-- One row per seat. Two nameless players in one play share a player_id.
CREATE TABLE play_players (
  id TEXT PRIMARY KEY, play_id TEXT NOT NULL REFERENCES plays(id),
  position INTEGER NOT NULL,
  player_id TEXT REFERENCES players(id),         -- NULL: the file names nobody
  name_on_play TEXT,
  score_text TEXT, score_total REAL,
  winner INTEGER NOT NULL DEFAULT 0 CHECK (winner IN (0, 1)),
  rank INTEGER,
  new_to_game INTEGER NOT NULL DEFAULT 0 CHECK (new_to_game IN (0, 1)),
  start_player INTEGER NOT NULL DEFAULT 0 CHECK (start_player IN (0, 1)),
  seat_order INTEGER, start_position TEXT, role TEXT, team TEXT, team_role TEXT,
  UNIQUE (play_id, position),
  CHECK (score_text IS NOT NULL OR score_total IS NULL)
) STRICT;
CREATE INDEX play_players_player ON play_players(player_id);

CREATE TABLE play_expansions (
  play_id TEXT NOT NULL REFERENCES plays(id),
  game_id TEXT NOT NULL REFERENCES games(id),
  bgg_play_id INTEGER CHECK (bgg_play_id > 0),
  PRIMARY KEY (play_id, game_id)
) STRICT, WITHOUT ROWID;

-- One filled cell of a sheet. source_key is kept when the cell matches nobody in the play.
CREATE TABLE score_entries (
  id TEXT PRIMARY KEY, play_id TEXT NOT NULL REFERENCES plays(id),
  play_player_id TEXT REFERENCES play_players(id), source_key TEXT,
  cell TEXT NOT NULL, value_text TEXT NOT NULL, value_total REAL,
  CHECK ((play_player_id IS NULL) <> (source_key IS NULL))
) STRICT;
CREATE UNIQUE INDEX score_entries_cell ON score_entries(play_player_id, cell)
  WHERE play_player_id IS NOT NULL;
CREATE INDEX score_entries_play ON score_entries(play_id);

-- The play as the file had it. Never sent in the feed.
CREATE TABLE play_originals (
  play_id TEXT PRIMARY KEY REFERENCES plays(id), original TEXT NOT NULL
) STRICT;

CREATE TABLE imports (
  id TEXT PRIMARY KEY, at TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id),
  source TEXT NOT NULL, source_version TEXT, file_digest TEXT NOT NULL,
  counts TEXT NOT NULL CHECK (json_valid(counts))
) STRICT;

CREATE TABLE import_links (
  source TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('game', 'player', 'place', 'play')),
  source_uuid TEXT NOT NULL,                     -- lower case
  entity_id TEXT NOT NULL,
  content_digest TEXT NOT NULL,
  entity_version INTEGER NOT NULL,               -- when last written by an import
  import_id TEXT NOT NULL REFERENCES imports(id),
  PRIMARY KEY (source, kind, source_uuid)
) STRICT, WITHOUT ROWID;
CREATE INDEX import_links_entity ON import_links(kind, entity_id);

CREATE TABLE changes (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type TEXT NOT NULL, entity_id TEXT NOT NULL,
  op TEXT NOT NULL CHECK (op IN ('upsert', 'delete')),
  version INTEGER NOT NULL, data TEXT,
  CHECK ((op = 'delete') = (data IS NULL))
) STRICT;

CREATE TABLE history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id),
  entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, version INTEGER NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('create', 'update', 'delete', 'restore')),
  fields TEXT NOT NULL CHECK (json_valid(fields)),
  import_id TEXT REFERENCES imports(id)
) STRICT;
CREATE INDEX history_entity ON history(entity_type, entity_id, id);
