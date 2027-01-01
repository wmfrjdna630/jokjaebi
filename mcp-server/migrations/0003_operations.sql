CREATE TABLE access_policy (
    user_id TEXT PRIMARY KEY REFERENCES users(id),
    nickname TEXT NOT NULL DEFAULT '',
    memo TEXT NOT NULL DEFAULT '',
    app_channel TEXT NOT NULL DEFAULT 'prod',
    requested_at INTEGER,
    tier TEXT NOT NULL DEFAULT 'FREE',
    blocked INTEGER NOT NULL DEFAULT 0,
    vision TEXT NOT NULL DEFAULT 'none',
    cloud TEXT NOT NULL DEFAULT 'none',
    dots TEXT NOT NULL DEFAULT 'none',
    daily INTEGER,
    monthly INTEGER,
    last_sync INTEGER,
    version TEXT NOT NULL DEFAULT 'initial'
) STRICT;

INSERT INTO access_policy(user_id, cloud, dots)
SELECT id, 'approved', 'approved' FROM users;

CREATE TABLE service_config (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    encrypted_key TEXT,
    model TEXT NOT NULL DEFAULT 'gemini-3.5-flash-lite',
    enabled INTEGER NOT NULL DEFAULT 0,
    pilot INTEGER NOT NULL DEFAULT 0,
    daily INTEGER NOT NULL DEFAULT 10,
    monthly INTEGER NOT NULL DEFAULT 100,
    total_daily INTEGER NOT NULL DEFAULT 50,
    total_monthly INTEGER NOT NULL DEFAULT 500,
    notice TEXT NOT NULL DEFAULT '',
    maintenance INTEGER NOT NULL DEFAULT 0,
    min_version INTEGER NOT NULL DEFAULT 0,
    version TEXT NOT NULL DEFAULT 'initial'
) STRICT;
INSERT INTO service_config(id) VALUES (1);

CREATE TABLE operations (
    id TEXT PRIMARY KEY,
    user_id TEXT REFERENCES users(id),
    created_at INTEGER NOT NULL,
    kind TEXT NOT NULL,
    result TEXT NOT NULL
) STRICT;
CREATE INDEX operations_by_kind ON operations(kind, created_at);
CREATE INDEX operations_by_user ON operations(user_id, kind, created_at);
CREATE INDEX snapshots_by_user ON snapshots(user_id);
CREATE INDEX oauth_by_user ON oauth_codes(user_id);
