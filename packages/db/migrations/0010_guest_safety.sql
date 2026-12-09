CREATE TABLE player_blocks (
  blocker_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  blocked_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  created_at bigint NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);
CREATE INDEX player_blocks_reverse ON player_blocks (blocked_id, blocker_id);
CREATE TABLE player_reports (
  id uuid PRIMARY KEY,
  reporter_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  target_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  context_id uuid NOT NULL,
  context_kind text NOT NULL CHECK (context_kind IN ('room', 'match')),
  category text NOT NULL CHECK (category IN ('name', 'abuse', 'disruption', 'other')),
  evidence_name text,
  created_at bigint NOT NULL,
  decision text CHECK (decision IN ('resolved', 'dismissed')),
  CHECK (reporter_id <> target_id),
  UNIQUE (reporter_id, target_id, context_id, context_kind, category)
);
CREATE INDEX player_reports_reporter_history ON player_reports (reporter_id, created_at);
CREATE INDEX player_reports_target ON player_reports (target_id);
CREATE INDEX player_reports_pending ON player_reports (created_at) WHERE decision IS NULL;
CREATE TABLE guest_restrictions (
  guest_id uuid PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE
);
CREATE TABLE moderation_actions (
  id uuid PRIMARY KEY,
  target_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  report_id uuid REFERENCES player_reports(id) ON DELETE SET NULL,
  operator_label text NOT NULL,
  action text NOT NULL,
  reason text NOT NULL,
  created_at bigint NOT NULL
);
CREATE INDEX moderation_actions_target ON moderation_actions (target_id);
CREATE INDEX moderation_actions_report ON moderation_actions (report_id);
CREATE TABLE guest_enrollments (
  proof_digest text PRIMARY KEY,
  guest_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  session_ciphertext text NOT NULL,
  expires_at bigint NOT NULL
);
CREATE INDEX guest_enrollments_expiry ON guest_enrollments (expires_at);
CREATE INDEX guest_enrollments_guest ON guest_enrollments (guest_id);

DO $$
DECLARE
  table_names text := 'player_blocks, player_reports, guest_restrictions, moderation_actions, guest_enrollments';
  name text;
  client_role text;
BEGIN
  FOREACH name IN ARRAY string_to_array(table_names, ', ') LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
  END LOOP;
  EXECUTE 'REVOKE ALL PRIVILEGES ON ' || table_names || ' FROM PUBLIC';
  FOR client_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated') LOOP
    EXECUTE format('REVOKE ALL PRIVILEGES ON %s FROM %I', table_names, client_role);
  END LOOP;
END $$;

CREATE INDEX live_rooms_safety_members ON live_rooms USING gin ((state->'players') jsonb_path_ops);
