-- Keep each existing ledger in the channel recorded on its access policy.
UPDATE access_policy SET app_channel='prod' WHERE app_channel NOT IN ('prod', 'dev', 'admin');
CREATE UNIQUE INDEX access_policy_by_user_channel ON access_policy(user_id, app_channel);

CREATE TABLE google_identities_new (
    google_sub TEXT NOT NULL,
    app_channel TEXT NOT NULL CHECK(app_channel IN ('prod', 'dev', 'admin')),
    user_id TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL,
    display_name TEXT NOT NULL DEFAULT '',
    linked_at INTEGER NOT NULL,
    PRIMARY KEY (google_sub, app_channel),
    UNIQUE (google_sub, app_channel, user_id),
    FOREIGN KEY (user_id, app_channel) REFERENCES access_policy(user_id, app_channel)
) STRICT;

INSERT INTO google_identities_new(google_sub, app_channel, user_id, email, display_name, linked_at)
SELECT g.google_sub, p.app_channel, g.user_id, g.email, g.display_name, g.linked_at
FROM google_identities g JOIN access_policy p ON p.user_id=g.user_id;

CREATE TABLE device_tokens_new (
    hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    google_sub TEXT,
    app_channel TEXT NOT NULL CHECK(app_channel IN ('prod', 'dev', 'admin')),
    FOREIGN KEY (user_id, app_channel) REFERENCES access_policy(user_id, app_channel),
    FOREIGN KEY (google_sub, app_channel, user_id) REFERENCES google_identities_new(google_sub, app_channel, user_id)
) STRICT;

-- Untagged tokens cannot prove their origin on an admin or previously shared ledger.
INSERT INTO device_tokens_new(hash, user_id, created_at, google_sub, app_channel)
SELECT d.hash, d.user_id, d.created_at, d.google_sub, p.app_channel
FROM device_tokens d JOIN access_policy p ON p.user_id=d.user_id
WHERE d.app_channel=p.app_channel OR (
    d.app_channel IS NULL AND d.google_sub IS NULL AND p.app_channel<>'admin' AND NOT EXISTS (
        SELECT 1 FROM device_tokens other WHERE other.user_id=d.user_id AND other.app_channel<>p.app_channel
    )
);

DROP TABLE device_tokens;
DROP TABLE google_identities;
ALTER TABLE google_identities_new RENAME TO google_identities;
ALTER TABLE device_tokens_new RENAME TO device_tokens;

-- Existing GPT connections to ledgers outside prod must be authorized again.
DELETE FROM oauth_tokens WHERE user_id IN (SELECT user_id FROM access_policy WHERE app_channel<>'prod');
DELETE FROM oauth_codes WHERE user_id IN (SELECT user_id FROM access_policy WHERE app_channel<>'prod');
