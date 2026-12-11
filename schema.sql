-- SmartMeet database schema. Import this file once into an empty database (MySQL 8.0+ or MariaDB 10.4+):
--   mysql -u USER -p DBNAME < schema.sql
-- Every statement uses IF NOT EXISTS, so re-running it is harmless. Nothing else is needed for a fresh install.
SET NAMES utf8mb4;

-- Accounts. Signed-in users can host meetings and open the admin page (is_super_admin).
CREATE TABLE IF NOT EXISTS users (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  email VARCHAR(190) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,       -- password_hash(); Google-only accounts get a random unusable one
  is_super_admin TINYINT(1) NOT NULL DEFAULT 0,
  session_version INT NOT NULL DEFAULT 0,    -- bump to sign a user out everywhere
  avatar_version INT UNSIGNED NOT NULL DEFAULT 0, -- 0 = no profile photo; bumped on each upload (cache-busting)
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Failed sign-in attempts, used to throttle password guessing (per email and per IP).
CREATE TABLE IF NOT EXISTS login_attempts (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  email VARCHAR(190) NOT NULL,
  ip VARCHAR(45) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_email_time (email, created_at),
  INDEX idx_ip_time (ip, created_at),
  INDEX idx_time (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Linked sign-in providers (Google). subject = the provider's stable user id (the OIDC `sub` claim).
CREATE TABLE IF NOT EXISTS user_oauth_accounts (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  provider VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  subject VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY oauth_subject (provider, subject),
  UNIQUE KEY oauth_user (user_id, provider),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Meetings. A room is created by a signed-in user, who becomes its host.
CREATE TABLE IF NOT EXISTS meet_rooms (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  code CHAR(12) NOT NULL UNIQUE,            -- abc-defg-hij
  title VARCHAR(120) NOT NULL DEFAULT '',
  host_user_id INT UNSIGNED NOT NULL,       -- users.id of the host
  knock TINYINT(1) NOT NULL DEFAULT 0,      -- 1 = guests must be admitted by the host
  is_private TINYINT(1) NOT NULL DEFAULT 0, -- 1 = hidden from the admin page and closed to super-admin observers
  notetaker_on TINYINT(1) NOT NULL DEFAULT 0,  -- 1 = final captions are stored in meet_transcript
  notetaker_since DATETIME NULL,            -- when it was last turned on (NULL while off)
  notetaker_by VARCHAR(80) NULL,            -- display name of the participant who last toggled it
  ended_at DATETIME NULL,                   -- set when the host ends the meeting
  deleted_at DATETIME NULL,                 -- set when the host deletes the meeting from their list (soft delete)
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX (host_user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- One row per person per join. role 'observer' rows are the super-admin observer access log.
CREATE TABLE IF NOT EXISTS meet_participants (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  room_id INT UNSIGNED NOT NULL,
  user_id INT UNSIGNED NULL,                -- NULL for guests
  name VARCHAR(80) NOT NULL,
  token_hash CHAR(64) NOT NULL,             -- sha256 of the participant token
  role ENUM('host','guest','observer') NOT NULL DEFAULT 'guest',
  status ENUM('waiting','joined','denied','left','removed') NOT NULL DEFAULT 'joined',
  state VARCHAR(255) NOT NULL DEFAULT '{}', -- JSON: {"mic":true,"cam":true,"hand":false,"screen":false}
  joined_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  admitted_at DATETIME NULL,                -- entered the call (joined directly or admitted from the lobby); NULL = never in the call
  last_seen DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  left_at DATETIME NULL,                    -- leave / removed / host end / replaced by a re-join
  device VARCHAR(80) NULL,                  -- coarse "Browser · OS" from the User-Agent at join
  chat_count INT UNSIGNED NOT NULL DEFAULT 0,
  reaction_count INT UNSIGNED NOT NULL DEFAULT 0,
  hand_count INT UNSIGNED NOT NULL DEFAULT 0,      -- hand raises (state hand false → true)
  caption_count INT UNSIGNED NOT NULL DEFAULT 0,   -- final caption lines sent
  mic_on_sec INT UNSIGNED NOT NULL DEFAULT 0,
  cam_on_sec INT UNSIGNED NOT NULL DEFAULT 0,
  screen_on_sec INT UNSIGNED NOT NULL DEFAULT 0,
  state_changed_at DATETIME NULL,           -- start of the open mic/cam/screen accumulator; NULL = closed
  INDEX (room_id, status),
  FOREIGN KEY (room_id) REFERENCES meet_rooms(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Signalling and chat relay. Rows older than 6 hours are deleted on join.
CREATE TABLE IF NOT EXISTS meet_signals (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  room_id INT UNSIGNED NOT NULL,
  from_pid INT UNSIGNED NOT NULL,
  to_pid INT UNSIGNED NULL,                 -- NULL = everyone in the room
  type VARCHAR(20) NOT NULL,
  data MEDIUMTEXT NOT NULL,                 -- base64 of a JSON payload (opaque to the server)
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX (room_id, id),
  FOREIGN KEY (room_id) REFERENCES meet_rooms(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Private in-call notes: one row per meeting and signed-in author. Only that user can read or write the row.
CREATE TABLE IF NOT EXISTS meet_notes (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  room_id INT UNSIGNED NOT NULL,
  user_id INT UNSIGNED NOT NULL,            -- users.id
  body MEDIUMTEXT NOT NULL,                 -- plain text, at most 200 KB (enforced by api/notes.php)
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_room_user (room_id, user_id),
  INDEX (user_id),
  FOREIGN KEY (room_id) REFERENCES meet_rooms(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Live transcript: one row per final caption line, stored only while the room's notetaker is on.
CREATE TABLE IF NOT EXISTS meet_transcript (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  room_id INT UNSIGNED NOT NULL,
  participant_id INT UNSIGNED NOT NULL,     -- speaker; for src='fallback' the person whose audio was transcribed
  speaker_name VARCHAR(80) NOT NULL,        -- meet_participants.name of that speaker
  cap_id VARCHAR(64) NOT NULL,              -- client caption id
  text VARCHAR(500) NOT NULL,               -- at most 500 characters (utf8mb4)
  ts_ms BIGINT NOT NULL,                    -- client epoch ms when the speech started
  dur_ms INT UNSIGNED NOT NULL DEFAULT 0,
  src ENUM('own','fallback') NOT NULL DEFAULT 'own',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_room_cap (room_id, cap_id),
  INDEX (room_id, id),
  INDEX (room_id, participant_id, ts_ms),   -- fallback dedupe lookup
  FOREIGN KEY (room_id) REFERENCES meet_rooms(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Cached AI notes: one row per meeting (api/ai_notes.php, app/ai.php).
CREATE TABLE IF NOT EXISTS meet_ai_notes (
  room_id INT UNSIGNED NOT NULL PRIMARY KEY,
  notes_json MEDIUMTEXT NOT NULL,           -- {overview, key_points, action_items, decisions, questions, topics}
  upto_id BIGINT UNSIGNED NOT NULL DEFAULT 0, -- newest meet_transcript.id covered by these notes
  engine VARCHAR(32) NOT NULL,              -- 'openai' or 'basic' (extractive fallback)
  model VARCHAR(64) NOT NULL DEFAULT '',
  generated_at DATETIME NOT NULL,
  final TINYINT(1) NOT NULL DEFAULT 0,      -- 1 = generated at the end of the meeting
  FOREIGN KEY (room_id) REFERENCES meet_rooms(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
