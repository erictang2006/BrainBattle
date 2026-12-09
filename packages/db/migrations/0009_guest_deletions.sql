-- The pending Auth job keeps its UUID until hard deletion succeeds. Completed
-- jobs retain only digests for revocation, receipt lookup and backup reconciliation.
CREATE TABLE guest_deletions (
  guest_digest text PRIMARY KEY CHECK (guest_digest ~ '^[0-9a-f]{64}$'),
  receipt_digest text UNIQUE CHECK (receipt_digest ~ '^[0-9a-f]{64}$'),
  pending_user_id uuid,
  requested_at bigint NOT NULL,
  next_attempt_at bigint NOT NULL,
  completed_at bigint,
  CHECK ((pending_user_id IS NULL) = (completed_at IS NOT NULL))
);

CREATE INDEX guest_deletions_pending ON guest_deletions (next_attempt_at)
  WHERE completed_at IS NULL;
CREATE INDEX matches_guest_deletion_host ON matches (host_id);
CREATE INDEX matches_guest_deletion_guest ON matches (guest_id);
ALTER TABLE profiles ADD COLUMN is_match_alias boolean NOT NULL DEFAULT false;

ALTER TABLE guest_deletions ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON guest_deletions FROM PUBLIC;
DO $$
DECLARE
  client_role text;
BEGIN
  FOR client_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated') LOOP
    EXECUTE format('REVOKE ALL PRIVILEGES ON guest_deletions FROM %I', client_role);
  END LOOP;
END $$;
