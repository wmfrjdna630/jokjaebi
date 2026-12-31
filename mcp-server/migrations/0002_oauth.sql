CREATE TABLE pairing_codes (
    hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    purpose TEXT NOT NULL CHECK (purpose IN ('device', 'dots')),
    expires_at INTEGER NOT NULL,
    consumed_by TEXT
) STRICT;

CREATE TABLE device_tokens (
    hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE oauth_clients (
    id TEXT PRIMARY KEY,
    redirect_uri TEXT NOT NULL UNIQUE
) STRICT;

CREATE TABLE oauth_codes (
    hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    client_id TEXT NOT NULL REFERENCES oauth_clients(id),
    resource TEXT NOT NULL,
    challenge TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    consumed_by TEXT
) STRICT;

CREATE TABLE oauth_tokens (
    hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    client_id TEXT NOT NULL REFERENCES oauth_clients(id),
    resource TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('access', 'refresh')),
    family TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    consumed_by TEXT
) STRICT;
CREATE INDEX oauth_tokens_by_family ON oauth_tokens(user_id, family);
CREATE INDEX pairing_codes_by_user ON pairing_codes(user_id, purpose);
