import { DatabaseSync } from 'node:sqlite';

/**
 * Opens SQLite database with strict physical separation between:
 * - `accounts`: non-PII pseudonymous identity (id, alias, created_at)
 * - `auth_credentials`: isolated credential table (email_hash, password_hash, tokens)
 *   never joined or selected in any public/resource query.
 * - `sessions`: hashed session tokens only (no IP, no user-agent).
 */
export function openDatabase(dbPath) {
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      alias TEXT NOT NULL,
      is_system INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS auth_credentials (
      user_id TEXT PRIMARY KEY,
      email_hash TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      email_verified INTEGER NOT NULL DEFAULT 0,
      verify_token_hash TEXT,
      verify_expires_at INTEGER,
      reset_token_hash TEXT,
      reset_expires_at INTEGER,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES accounts(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES accounts(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS resources (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      department TEXT NOT NULL,
      regulation TEXT NOT NULL,
      semester INTEGER NOT NULL,
      subject_code TEXT NOT NULL DEFAULT '',
      subject_name TEXT NOT NULL DEFAULT '',
      exam_type TEXT NOT NULL DEFAULT '',
      exam_year INTEGER,
      description TEXT NOT NULL DEFAULT '',
      body_text TEXT NOT NULL DEFAULT '',
      external_url TEXT NOT NULL DEFAULT '',
      helpful_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (owner_id) REFERENCES accounts(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS resource_files (
      id TEXT PRIMARY KEY,
      resource_id TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      storage_key TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      ext TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      metadata_stripped INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (resource_id) REFERENCES resources(id) ON DELETE CASCADE,
      FOREIGN KEY (owner_id) REFERENCES accounts(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS bookmarks (
      user_id TEXT NOT NULL,
      resource_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, resource_id),
      FOREIGN KEY (user_id) REFERENCES accounts(id) ON DELETE CASCADE,
      FOREIGN KEY (resource_id) REFERENCES resources(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS helpful_votes (
      user_id TEXT NOT NULL,
      resource_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, resource_id),
      FOREIGN KEY (user_id) REFERENCES accounts(id) ON DELETE CASCADE,
      FOREIGN KEY (resource_id) REFERENCES resources(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
    CREATE INDEX IF NOT EXISTS idx_resources_filters ON resources(category, department, regulation, semester, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_resources_owner ON resources(owner_id);
    CREATE INDEX IF NOT EXISTS idx_files_resource ON resource_files(resource_id);
    CREATE INDEX IF NOT EXISTS idx_credentials_verify ON auth_credentials(verify_token_hash);
    CREATE INDEX IF NOT EXISTS idx_credentials_reset ON auth_credentials(reset_token_hash);
  `);

  return db;
}

export function purgeExpiredSessions(db) {
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
}
