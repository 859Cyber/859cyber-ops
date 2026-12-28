-- ChangeControl: first schema.
-- Every row carries workspace_id so other teams can use the app later.
-- Times are ISO 8601 UTC text, e.g. 2026-12-28T15:04:05.000Z

CREATE TABLE workspaces (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE members (
  id            INTEGER PRIMARY KEY,
  workspace_id  INTEGER NOT NULL REFERENCES workspaces(id),
  email         TEXT NOT NULL COLLATE NOCASE,
  display_name  TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (workspace_id, email)
);

CREATE TABLE changes (
  id              INTEGER PRIMARY KEY,
  workspace_id    INTEGER NOT NULL REFERENCES workspaces(id),
  number          INTEGER NOT NULL,
  area            TEXT NOT NULL,
  title           TEXT NOT NULL,
  why             TEXT NOT NULL,
  risk            TEXT NOT NULL CHECK (risk IN ('low', 'medium', 'high')),
  risk_note       TEXT NOT NULL DEFAULT '',
  planned_at      TEXT,
  backout_plan    TEXT NOT NULL,
  verify_plan     TEXT NOT NULL,
  links           TEXT NOT NULL DEFAULT '',
  emergency       INTEGER NOT NULL DEFAULT 0,
  status          TEXT NOT NULL CHECK (status IN
                    ('needs_approval', 'sent_back', 'rejected', 'approved', 'done', 'rolled_back', 'failed')),
  requested_by    INTEGER NOT NULL REFERENCES members(id),
  decided_by      INTEGER REFERENCES members(id),
  decided_at      TEXT,
  decision_note   TEXT,
  closed_by       INTEGER REFERENCES members(id),
  closed_at       TEXT,
  result_note     TEXT,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (workspace_id, number),
  -- Nobody approves their own change, enforced by the database too.
  CHECK (decided_by IS NULL OR decided_by <> requested_by)
);
CREATE INDEX changes_by_status ON changes (workspace_id, status, updated_at);

-- Add-only history. The triggers below refuse every edit and delete.
CREATE TABLE history (
  id            INTEGER PRIMARY KEY,
  workspace_id  INTEGER NOT NULL REFERENCES workspaces(id),
  change_id     INTEGER NOT NULL REFERENCES changes(id),
  actor_id      INTEGER REFERENCES members(id),
  action        TEXT NOT NULL,
  detail        TEXT NOT NULL DEFAULT '',
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX history_by_change ON history (change_id, id);

CREATE TRIGGER history_no_update BEFORE UPDATE ON history
BEGIN
  SELECT RAISE(ABORT, 'history is add-only');
END;

CREATE TRIGGER history_no_delete BEFORE DELETE ON history
BEGIN
  SELECT RAISE(ABORT, 'history is add-only');
END;

CREATE TABLE notifications (
  id            INTEGER PRIMARY KEY,
  workspace_id  INTEGER NOT NULL REFERENCES workspaces(id),
  change_id     INTEGER NOT NULL REFERENCES changes(id),
  to_member     INTEGER NOT NULL REFERENCES members(id),
  kind          TEXT NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('sent', 'failed', 'skipped')),
  error         TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
