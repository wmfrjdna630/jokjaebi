CREATE TABLE users (
    id TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE ledgers (
    user_id TEXT PRIMARY KEY REFERENCES users(id),
    revision INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE TABLE entities (
    user_id TEXT NOT NULL REFERENCES users(id),
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    revision INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    PRIMARY KEY (user_id, key)
) STRICT;
CREATE INDEX entities_by_revision ON entities(user_id, revision);

CREATE TABLE op_logs (
    user_id TEXT NOT NULL REFERENCES users(id),
    revision INTEGER NOT NULL,
    op_id TEXT NOT NULL,
    source TEXT NOT NULL CHECK (source IN ('app', 'mcp', 'rollback')),
    action TEXT NOT NULL,
    summary TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    reverted_at INTEGER,
    PRIMARY KEY (user_id, revision),
    UNIQUE (user_id, op_id)
) STRICT;
CREATE INDEX op_dots ON op_logs(user_id, revision DESC) WHERE source = 'mcp';

CREATE TABLE snapshots (
    user_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    key TEXT NOT NULL,
    previous_value TEXT NOT NULL,
    previous_deleted INTEGER NOT NULL CHECK (previous_deleted IN (0, 1)),
    PRIMARY KEY (user_id, revision, key),
    FOREIGN KEY (user_id, revision) REFERENCES op_logs(user_id, revision)
) STRICT;
