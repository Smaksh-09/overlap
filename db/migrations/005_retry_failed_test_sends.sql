ALTER TABLE test_send_attempts DROP CONSTRAINT test_send_attempts_outreach_id_draft_revision_key;
ALTER TABLE test_send_attempts ADD COLUMN superseded_at timestamptz
  CHECK (superseded_at IS NULL OR status = 'UNKNOWN');

CREATE UNIQUE INDEX test_send_attempts_blocking_revision_idx
ON test_send_attempts (outreach_id, draft_revision)
WHERE status IN ('PENDING', 'ACCEPTED', 'UNKNOWN') AND superseded_at IS NULL;

CREATE INDEX test_send_attempts_latest_revision_idx
ON test_send_attempts (outreach_id, draft_revision, created_at DESC);
