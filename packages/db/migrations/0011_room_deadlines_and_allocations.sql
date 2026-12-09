ALTER TABLE live_rooms ADD COLUMN next_wake_at bigint DEFAULT 0;
UPDATE live_rooms SET next_wake_at = CASE state->>'status'
  WHEN 'lobby' THEN (state->>'expiresAt')::bigint
  WHEN 'running' THEN 0
  ELSE NULL END;
CREATE INDEX live_rooms_due ON live_rooms (next_wake_at, id) WHERE next_wake_at IS NOT NULL;
CREATE INDEX live_rooms_history_recency ON live_rooms (updated_at DESC, id DESC);
CREATE INDEX matches_host_recency ON matches (host_id, created_at DESC, id DESC);
CREATE INDEX matches_guest_recency ON matches (guest_id, created_at DESC, id DESC);
CREATE INDEX attempts_player_matches ON attempts (player_id, match_id);

CREATE TABLE allocation_retries (
  guest_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  request_key uuid NOT NULL,
  fingerprint text NOT NULL,
  resource text NOT NULL,
  expires_at bigint NOT NULL,
  PRIMARY KEY (guest_id, request_key)
);
CREATE INDEX allocation_retries_expiry ON allocation_retries (expires_at, guest_id, request_key);
ALTER TABLE allocation_retries ENABLE ROW LEVEL SECURITY;
DO $$
DECLARE
  client_role text;
  column_grant record;
  table_names text[] := ARRAY['brain_migrations', 'profiles', 'matches', 'rounds', 'attempts', 'live_rooms',
    'guest_deletions', 'player_blocks', 'player_reports', 'guest_restrictions', 'moderation_actions',
    'guest_enrollments', 'allocation_retries'];
  qualified_tables text;
BEGIN
  SELECT string_agg(format('public.%I', name), ', ') INTO qualified_tables
    FROM unnest(table_names) AS name;
  EXECUTE 'REVOKE ALL ON ' || qualified_tables || ' FROM PUBLIC';
  FOR client_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated') LOOP
    EXECUTE format('REVOKE ALL ON %s FROM %I', qualified_tables, client_role);
  END LOOP;
  -- Table-level REVOKE does not remove explicitly granted column access.
  FOR column_grant IN SELECT table_name, column_name, grantee
    FROM information_schema.column_privileges
    WHERE table_schema = 'public'
      AND grantee IN ('anon', 'authenticated', 'PUBLIC')
      AND table_name = ANY(table_names)
  LOOP
    EXECUTE format('REVOKE ALL (%I) ON public.%I FROM %s', column_grant.column_name,
      column_grant.table_name, CASE WHEN column_grant.grantee = 'PUBLIC' THEN 'PUBLIC'
        ELSE quote_ident(column_grant.grantee) END);
  END LOOP;
END $$;
