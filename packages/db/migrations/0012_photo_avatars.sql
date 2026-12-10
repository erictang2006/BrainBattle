ALTER TABLE profiles ADD COLUMN photo_avatar_id uuid;
ALTER TABLE profiles ADD COLUMN photo_rejected_at bigint;

CREATE TABLE photo_avatars (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL,
  state text NOT NULL CHECK (state IN ('uploading', 'pending', 'approved', 'delete')),
  created_at bigint NOT NULL,
  retry_at bigint NOT NULL
);
CREATE UNIQUE INDEX photo_avatars_one_candidate ON photo_avatars (owner_id) WHERE state IN ('uploading', 'pending');
CREATE UNIQUE INDEX photo_avatars_one_approved ON photo_avatars (owner_id) WHERE state = 'approved';
CREATE INDEX photo_avatars_owner ON photo_avatars (owner_id);
CREATE INDEX photo_avatars_cleanup ON photo_avatars (retry_at, id) WHERE state IN ('uploading', 'delete');
CREATE INDEX photo_avatars_review ON photo_avatars (created_at) WHERE state = 'pending';

ALTER TABLE moderation_actions ADD COLUMN avatar_id uuid;
ALTER TABLE player_reports ADD COLUMN evidence_avatar_id uuid;
ALTER TABLE player_reports DROP CONSTRAINT player_reports_category_check;
ALTER TABLE player_reports ADD CONSTRAINT player_reports_category_check
  CHECK (category IN ('name', 'abuse', 'disruption', 'other', 'avatar'));

-- Preserve the existing uniqueness rule for other reports and deduplicate avatar reports per image.
DO $$
DECLARE prior text;
BEGIN
  SELECT conname INTO STRICT prior FROM pg_constraint WHERE conrelid = 'public.player_reports'::regclass AND contype = 'u';
  EXECUTE format('ALTER TABLE public.player_reports DROP CONSTRAINT %I', prior);
END $$;
CREATE UNIQUE INDEX player_reports_original_once
  ON player_reports (reporter_id, target_id, context_id, context_kind, category)
  WHERE category <> 'avatar';
CREATE UNIQUE INDEX player_reports_avatar_once
  ON player_reports (reporter_id, target_id, context_id, context_kind, evidence_avatar_id)
  WHERE category = 'avatar';

ALTER TABLE photo_avatars ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON photo_avatars FROM PUBLIC;
DO $$
DECLARE client_role text;
BEGIN
  FOR client_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated') LOOP
    EXECUTE format('REVOKE ALL ON public.photo_avatars FROM %I', client_role);
  END LOOP;
END $$;
