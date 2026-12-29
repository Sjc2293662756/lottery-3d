CREATE TABLE IF NOT EXISTS schema_history (
  version INT PRIMARY KEY, applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS accounts (
  username VARCHAR(48) PRIMARY KEY, secret VARCHAR(200) NOT NULL, is_admin TINYINT NOT NULL DEFAULT 0,
  enabled TINYINT NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS sessions (
  digest CHAR(64) PRIMARY KEY, username VARCHAR(48) NOT NULL, expires_at DATETIME(3) NOT NULL,
  FOREIGN KEY (username) REFERENCES accounts(username), INDEX(expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS events (
  id VARCHAR(48) PRIMARY KEY, code VARCHAR(48) NOT NULL UNIQUE, title VARCHAR(50) NOT NULL,
  mode ENUM('scan','import') NOT NULL, status ENUM('draft','open','locked','live','finished','archived') NOT NULL,
  version INT NOT NULL DEFAULT 1, roster_version INT NOT NULL DEFAULT 0, style_version INT NOT NULL DEFAULT 1,
  next_num INT NOT NULL DEFAULT 1, prizes JSON NOT NULL, appearance JSON NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), claim_until DATETIME(3) NULL,
  pair_digest CHAR(64) NULL, pair_until DATETIME(3) NULL, device CHAR(64) NULL,
  epoch INT NOT NULL DEFAULT 0, last_seen DATETIME(3) NULL, pending TINYINT NOT NULL DEFAULT 0,
  paused TINYINT NOT NULL DEFAULT 0, legacy_hash CHAR(64) NULL, INDEX(status,created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS event_roles (
  event_id VARCHAR(48) NOT NULL, username VARCHAR(48) NOT NULL,
  permission ENUM('owner','operator','host','staff') NOT NULL,
  PRIMARY KEY(event_id,username), FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
  FOREIGN KEY (username) REFERENCES accounts(username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS participants (
  event_id VARCHAR(48) NOT NULL, id CHAR(32) NOT NULL, num INT UNSIGNED NOT NULL,
  name VARCHAR(64) NOT NULL, employee_id VARCHAR(64) NULL, department VARCHAR(64) NOT NULL DEFAULT '',
  avatar CHAR(64) NULL, wish VARCHAR(120) NOT NULL DEFAULT '', approved TINYINT NOT NULL DEFAULT 0,
  eligible TINYINT NOT NULL DEFAULT 1, reason VARCHAR(160) NULL, ticket CHAR(64) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY(event_id,id), UNIQUE(event_id,num), UNIQUE(event_id,employee_id), UNIQUE(event_id,ticket),
  INDEX(event_id,eligible,num), INDEX(event_id,approved,num), FOREIGN KEY(event_id) REFERENCES events(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS runs (
  event_id VARCHAR(48) PRIMARY KEY, id CHAR(32) UNIQUE NOT NULL, snapshot JSON NOT NULL,
  binding VARCHAR(128) NULL, revision BIGINT UNSIGNED NOT NULL DEFAULT 0,
  correction JSON NULL, FOREIGN KEY(event_id) REFERENCES events(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS publications (
  event_id VARCHAR(48) NOT NULL, revision BIGINT UNSIGNED NOT NULL, content_hash CHAR(64) NOT NULL,
  PRIMARY KEY(event_id,revision), FOREIGN KEY(event_id) REFERENCES runs(event_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS awards (
  id CHAR(32) PRIMARY KEY, event_id VARCHAR(48) NOT NULL, pid CHAR(32) NOT NULL, prize_id VARCHAR(48) NOT NULL,
  prize VARCHAR(256) NOT NULL, draw_index INT UNSIGNED NOT NULL, state ENUM('issued','held','redeemed','void') NOT NULL DEFAULT 'issued',
  active_pid CHAR(32) GENERATED ALWAYS AS (IF(state='void',NULL,pid)) STORED,
  legacy_claim CHAR(64) NULL UNIQUE, redeemed_by VARCHAR(48) NULL, redeemed DATETIME(3) NULL,
  issued DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE(event_id,active_pid), UNIQUE(event_id,draw_index,pid), INDEX(event_id,state),
  FOREIGN KEY(event_id,pid) REFERENCES participants(event_id,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS receipts (
  event_id VARCHAR(48) NOT NULL, actor VARCHAR(80) NOT NULL, request_id VARCHAR(96) NOT NULL,
  fingerprint CHAR(64) NOT NULL, response JSON NOT NULL,
  PRIMARY KEY(event_id,actor,request_id), FOREIGN KEY(event_id) REFERENCES events(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS audit_log (
  seq BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, event_id VARCHAR(48) NOT NULL, actor VARCHAR(80) NOT NULL,
  action VARCHAR(64) NOT NULL, detail VARCHAR(300) NOT NULL DEFAULT '',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), INDEX(event_id,seq)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS ticket_recovery (
  event_id VARCHAR(48) NOT NULL, pid CHAR(32) NOT NULL, digest CHAR(64) UNIQUE NOT NULL,
  expires_at DATETIME(3) NOT NULL, PRIMARY KEY(event_id,pid),
  FOREIGN KEY(event_id,pid) REFERENCES participants(event_id,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS old_links (
  code VARCHAR(48) PRIMARY KEY, event_id VARCHAR(48) NOT NULL,
  FOREIGN KEY(event_id) REFERENCES events(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS additional_draws (
  event_id VARCHAR(48) PRIMARY KEY, parent_id VARCHAR(48) NOT NULL,
  scope ENUM('remaining','all') NOT NULL, parent_revision BIGINT UNSIGNED NOT NULL,
  FOREIGN KEY(event_id) REFERENCES events(id), FOREIGN KEY(parent_id) REFERENCES events(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS claim_reviews (
  award_id CHAR(32) PRIMARY KEY, event_id VARCHAR(48) NOT NULL,
  requested_by VARCHAR(48) NOT NULL, reason VARCHAR(160) NOT NULL,
  requested_at DATETIME(3) NOT NULL, decision VARCHAR(20) NULL, reviewer VARCHAR(48) NULL,
  FOREIGN KEY(award_id) REFERENCES awards(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

INSERT IGNORE INTO schema_history(version) VALUES(1);
INSERT IGNORE INTO schema_history(version) VALUES(3);
