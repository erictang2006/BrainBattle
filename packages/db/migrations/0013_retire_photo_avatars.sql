-- Preserve the inventory if an environment used photo uploads. Storage objects
-- need a separate authorized cleanup so this migration never orphans managed media.
LOCK TABLE photo_avatars IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM photo_avatars)
     OR EXISTS (SELECT 1 FROM profiles WHERE photo_avatar_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Legacy avatar objects must be reconciled before retiring their database records';
  END IF;
END $$;

DROP TABLE photo_avatars;
ALTER TABLE profiles DROP COLUMN photo_avatar_id, DROP COLUMN photo_rejected_at;
DROP INDEX player_reports_avatar_once;
ALTER TABLE player_reports DROP COLUMN evidence_avatar_id;
ALTER TABLE moderation_actions DROP COLUMN avatar_id;

-- Keep historical reports and decisions, including the old category on existing
-- reports. New reports can only use the preset-only application's categories.
