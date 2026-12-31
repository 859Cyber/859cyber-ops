-- Phone alerts (Web Push). One row per device a member turned alerts on for.
CREATE TABLE push_subscriptions (
  id               INTEGER PRIMARY KEY,
  workspace_id     INTEGER NOT NULL REFERENCES workspaces(id),
  member_id        INTEGER NOT NULL REFERENCES members(id),
  endpoint         TEXT NOT NULL UNIQUE,
  p256dh           TEXT NOT NULL,
  auth             TEXT NOT NULL,
  label            TEXT NOT NULL DEFAULT 'Device',
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_success_at  TEXT,
  failures         INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX push_by_member ON push_subscriptions (workspace_id, member_id);

-- Notifications now go out by email and by push; record which.
ALTER TABLE notifications ADD COLUMN channel TEXT NOT NULL DEFAULT 'email';
