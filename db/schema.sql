-- Canonical D1 schema for Karaoke Theater (`nixlabs-outro` database)
-- Preserves exact table and column contracts used by Cloudflare Pages Functions.

CREATE TABLE IF NOT EXISTS song_links (
  code TEXT PRIMARY KEY,
  song_id TEXT NOT NULL,
  file_name TEXT NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_song_links_song_id ON song_links(song_id);
CREATE INDEX IF NOT EXISTS idx_song_links_file_name ON song_links(file_name);

CREATE TABLE IF NOT EXISTS anonymous_users (
  kr_id TEXT PRIMARY KEY,
  fp_hash TEXT NOT NULL UNIQUE,
  views INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  last_seen TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS song_votes (
  file_name TEXT PRIMARY KEY,
  likes INTEGER NOT NULL DEFAULT 0,
  dislikes INTEGER NOT NULL DEFAULT 0,
  views INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS user_song_votes (
  username TEXT,
  kr_id TEXT,
  file_name TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('like', 'dislike')),
  timestamp TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_user_song_votes_username
  ON user_song_votes(username, file_name)
  WHERE username IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_user_song_votes_kr_id
  ON user_song_votes(kr_id, file_name)
  WHERE kr_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE
);
