-- Additive integrity hardening. No player rows are rewritten or removed.

-- 1. Indexes no query depends on. Code addresses live_rooms by the unique code index, orders rooms by
-- live_rooms_due / live_rooms_history_recency, and reads matches through the recency indexes whose
-- leading column is host_id / guest_id (which also serve profile foreign-key checks).
DROP INDEX IF EXISTS live_rooms_running_code;
DROP INDEX IF EXISTS live_rooms_housekeeping_order;
DROP INDEX IF EXISTS matches_host;
DROP INDEX IF EXISTS matches_guest;
DROP INDEX IF EXISTS matches_guest_deletion_host;
DROP INDEX IF EXISTS matches_guest_deletion_guest;

-- 2. A settled attempt is all-or-nothing. NOT VALID checks every new or changed row without scanning
-- history; run VALIDATE CONSTRAINT after auditing existing data. answer and submission_id may stay NULL.
ALTER TABLE attempts ADD CONSTRAINT attempts_settled_together CHECK (
  (submitted_at IS NULL AND score IS NULL AND correct IS NULL AND timed_out IS NULL)
  OR (submitted_at IS NOT NULL AND score IS NOT NULL AND correct IS NOT NULL AND timed_out IS NOT NULL)
) NOT VALID;

CREATE OR REPLACE FUNCTION attempts_settled_is_final() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.submitted_at IS NOT NULL AND (
    NEW.submitted_at IS DISTINCT FROM OLD.submitted_at
    OR NEW.score IS DISTINCT FROM OLD.score
    OR NEW.answer IS DISTINCT FROM OLD.answer
    OR NEW.correct IS DISTINCT FROM OLD.correct
    OR NEW.timed_out IS DISTINCT FROM OLD.timed_out
  ) THEN
    RAISE EXCEPTION 'A settled attempt cannot be changed.' USING ERRCODE = '23000';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS attempts_settled_final ON attempts;
CREATE TRIGGER attempts_settled_final BEFORE UPDATE ON attempts
  FOR EACH ROW EXECUTE FUNCTION attempts_settled_is_final();

-- 3. Avatar reports must name the image they report.
ALTER TABLE player_reports ADD CONSTRAINT player_reports_avatar_evidence
  CHECK (category <> 'avatar' OR evidence_avatar_id IS NOT NULL) NOT VALID;

-- 4. Tables created later by this role stay private to the API. PGlite has no client roles.
DO $$
DECLARE
  client_role text;
BEGIN
  FOR client_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated') LOOP
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', client_role);
  END LOOP;
END $$;
