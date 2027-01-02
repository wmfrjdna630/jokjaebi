CREATE TABLE app_logs (
    id TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL,
    received_at INTEGER NOT NULL,
    user_id TEXT REFERENCES users(id),
    app_channel TEXT NOT NULL CHECK(app_channel IN ('prod', 'dev', 'admin', 'server')),
    source TEXT NOT NULL CHECK(source IN ('android', 'web', 'server')),
    level TEXT NOT NULL CHECK(level IN ('DEBUG', 'INFO', 'WARN', 'ERROR')),
    component TEXT NOT NULL,
    event TEXT NOT NULL,
    error_type TEXT NOT NULL DEFAULT '',
    callsite TEXT NOT NULL DEFAULT '',
    version_code INTEGER,
    meta_json TEXT NOT NULL DEFAULT '{}'
) STRICT;

CREATE INDEX app_logs_by_time ON app_logs(created_at DESC, id DESC);
CREATE INDEX app_logs_by_filter ON app_logs(app_channel, level, created_at DESC);
CREATE INDEX app_logs_by_component ON app_logs(component, created_at DESC);
CREATE INDEX app_logs_by_user ON app_logs(user_id, created_at DESC);

ALTER TABLE service_config ADD COLUMN log_upload_level TEXT NOT NULL DEFAULT 'WARN'
    CHECK(log_upload_level IN ('OFF', 'ERROR', 'WARN', 'INFO', 'DEBUG'));

CREATE TABLE app_log_cleanup (id INTEGER PRIMARY KEY CHECK(id=1), last_run INTEGER NOT NULL) STRICT;
INSERT INTO app_log_cleanup VALUES (1, 0);
