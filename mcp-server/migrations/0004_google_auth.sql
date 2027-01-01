CREATE TABLE google_identities (
    google_sub TEXT PRIMARY KEY,
    user_id TEXT NOT NULL UNIQUE REFERENCES users(id),
    email TEXT NOT NULL,
    display_name TEXT NOT NULL DEFAULT '',
    linked_at INTEGER NOT NULL
) STRICT;

CREATE TABLE google_auth_states (
    state TEXT PRIMARY KEY,
    flow TEXT NOT NULL CHECK(flow IN ('app_start', 'app', 'dots', 'consent')),
    payload TEXT NOT NULL,
    browser_hash TEXT,
    expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX google_auth_states_expiration ON google_auth_states(expires_at);

CREATE TABLE app_auth_codes (
    code_hash TEXT PRIMARY KEY,
    payload TEXT NOT NULL,
    challenge TEXT NOT NULL,
    expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX app_auth_codes_expiration ON app_auth_codes(expires_at);

ALTER TABLE device_tokens ADD COLUMN google_sub TEXT REFERENCES google_identities(google_sub);
ALTER TABLE device_tokens ADD COLUMN app_channel TEXT;

DELETE FROM pairing_codes WHERE purpose='dots';

UPDATE service_config SET daily=10, monthly=100, version=lower(hex(randomblob(16)))
WHERE id=1 AND daily=3 AND monthly=20;
