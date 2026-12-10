-- Preserve the inventory if an environment used photo uploads. Storage objects
-- need a separate authorized cleanup so this migration never orphans managed media.
DO $$
BEGIN
  IF to_regclass('public.photo_avatars') IS NOT NULL THEN
    LOCK TABLE photo_avatars IN ACCESS EXCLUSIVE MODE;
    IF EXISTS (SELECT 1 FROM photo_avatars)
       OR EXISTS (SELECT 1 FROM profiles WHERE photo_avatar_id IS NOT NULL) THEN
      RAISE EXCEPTION 'Legacy avatar objects must be reconciled before retiring their database records';
    END IF;
  END IF;
END $$;

DROP TABLE IF EXISTS photo_avatars;
ALTER TABLE profiles DROP COLUMN IF EXISTS photo_avatar_id, DROP COLUMN IF EXISTS photo_rejected_at;
DROP INDEX IF EXISTS player_reports_avatar_once;
ALTER TABLE player_reports DROP COLUMN IF EXISTS evidence_avatar_id;
ALTER TABLE moderation_actions DROP COLUMN IF EXISTS avatar_id;

-- Keep historical reports and decisions, including the old category on existing
-- reports. New reports can only use the preset-only application's categories.

-- Account deletion must also find a guest whose sole reference is a lobby removal.
CREATE INDEX IF NOT EXISTS live_rooms_kicked_players
  ON live_rooms USING gin ((state->'kickedPlayers') jsonb_path_ops);
