-- The order of the history, written exactly as its query writes it.
DROP INDEX plays_order;
CREATE INDEX plays_history ON plays(played_on, COALESCE(entered_at, played_at, ''), id)
  WHERE deleted_at IS NULL;
CREATE INDEX plays_bin ON plays(deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX plays_place ON plays(place_id);
CREATE INDEX play_expansions_game ON play_expansions(game_id);
-- Who sat in a play and who won it, without reading the seats themselves.
CREATE INDEX play_players_counted ON play_players(play_id, player_id, winner);

-- A record joined with another is marked deleted, and says where it went.
ALTER TABLE games ADD COLUMN merged_into TEXT REFERENCES games(id);
ALTER TABLE players ADD COLUMN merged_into TEXT REFERENCES players(id);
ALTER TABLE places ADD COLUMN merged_into TEXT REFERENCES places(id);

-- A link that came here by joining: what the file calls it is no longer compared.
ALTER TABLE import_links ADD COLUMN joined INTEGER NOT NULL DEFAULT 0 CHECK (joined IN (0, 1));
