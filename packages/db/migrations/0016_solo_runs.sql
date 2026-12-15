-- One row per completed Solo run. Solo rooms stay the source of truth for play;
-- this table is the indexed record that personal bests, run counts and recent
-- Solo history read, instead of scanning every room's JSONB state.
CREATE TABLE IF NOT EXISTS solo_runs (
  room_id uuid PRIMARY KEY REFERENCES live_rooms(id) ON DELETE CASCADE,
  guest_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  code text NOT NULL,
  format text NOT NULL CHECK (format IN ('counting-boxes', 'visual-memory', 'number-memory',
    'reaction-time', 'odd-one-out', 'quick-math', 'object-memory')),
  experience_version integer,
  round_count integer,
  score integer,
  level integer,
  correct integer,
  incorrect integer,
  average_ms double precision,
  fastest_ms integer,
  completed_at bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS solo_runs_guest_recent
  ON solo_runs (guest_id, completed_at DESC, room_id DESC);

ALTER TABLE solo_runs ENABLE ROW LEVEL SECURITY;
DO $$
DECLARE
  client_role text;
BEGIN
  REVOKE ALL PRIVILEGES ON solo_runs FROM PUBLIC;
  FOR client_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated') LOOP
    EXECUTE format('REVOKE ALL PRIVILEGES ON solo_runs FROM %I', client_role);
  END LOOP;
END $$;

-- Backfill Solo runs completed before this table existed. Field choices match
-- LiveService.soloRun. A run whose player left (`left`, or finishReason 'left'
-- in Visual/Number Memory and Reaction Time), and a Reaction Time run that ran
-- out of time, is not a finished run and is skipped. Rooms keep no completion
-- time, so a backfilled run uses the room's last update; a later Play Again can
-- make that slightly later than the run itself. Every cast is guarded so one
-- malformed legacy room cannot abort the migration: such a room is skipped.
WITH solo AS MATERIALIZED (
  SELECT r.id, r.code, r.updated_at, r.state, (r.state->>'hostId')::uuid AS host, f.format, f.game
  FROM live_rooms AS r
  CROSS JOIN LATERAL (SELECT CASE
      WHEN r.state ? 'survival' THEN 'counting-boxes'
      WHEN r.state ? 'memory' THEN 'visual-memory'
      WHEN r.state ? 'numberMemory' THEN 'number-memory'
      WHEN r.state ? 'reaction' THEN 'reaction-time'
      WHEN r.state ? 'odd' THEN 'odd-one-out'
      WHEN r.state ? 'quickMath' THEN 'quick-math'
      WHEN r.state ? 'objectMemory' THEN 'object-memory'
    END AS format, CASE
      WHEN r.state ? 'survival' THEN 'survival'
      WHEN r.state ? 'memory' THEN 'memory'
      WHEN r.state ? 'numberMemory' THEN 'numberMemory'
      WHEN r.state ? 'reaction' THEN 'reaction'
      WHEN r.state ? 'odd' THEN 'odd'
      WHEN r.state ? 'quickMath' THEN 'quickMath'
      WHEN r.state ? 'objectMemory' THEN 'objectMemory'
    END AS game) AS f
  WHERE r.state->>'mode' = 'solo' AND r.state->>'status' = 'completed'
    AND NOT (r.state ? 'mixed') AND f.format IS NOT NULL
    AND r.state->>'hostId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND jsonb_typeof(r.state->f.game->'players') = 'array'
), runs AS MATERIALIZED (
  SELECT solo.*, p,
    -- Nested CASE: AND does not promise the array check runs before the scan.
    CASE WHEN jsonb_typeof(p->'attempts') = 'array' THEN
      CASE WHEN NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p->'attempts') AS a
        WHERE jsonb_typeof(a->'milliseconds') IS DISTINCT FROM 'number')
      THEN p->'attempts' END END AS attempts
  FROM solo CROSS JOIN LATERAL jsonb_array_elements(solo.state->solo.game->'players') AS p
  WHERE jsonb_typeof(p) = 'object' AND p->>'playerId' = solo.state->>'hostId'
    AND p->'left' IS DISTINCT FROM 'true'::jsonb
    AND coalesce(p->>'finishReason', '') <> 'left'
    AND (solo.format <> 'reaction-time' OR p->>'finishReason' = 'complete')
)
INSERT INTO solo_runs (room_id, guest_id, code, format, experience_version, round_count,
  score, level, correct, incorrect, average_ms, fastest_ms, completed_at)
SELECT id, host, code, format,
  CASE WHEN jsonb_typeof(state->'experienceVersion') = 'number' THEN round((state->'experienceVersion')::text::numeric)::integer END,
  CASE WHEN format = 'odd-one-out' THEN CASE WHEN jsonb_typeof(state->'odd'->'roundCount') = 'number' THEN round((state->'odd'->'roundCount')::text::numeric)::integer END END,
  CASE format
    WHEN 'odd-one-out' THEN CASE WHEN jsonb_typeof(p->'score') = 'number' THEN round((p->'score')::text::numeric)::integer END
    WHEN 'number-memory' THEN CASE WHEN jsonb_typeof(p->'score') = 'number' THEN round((p->'score')::text::numeric)::integer END
    WHEN 'visual-memory' THEN CASE WHEN jsonb_typeof(p->'score') = 'number' THEN round((p->'score')::text::numeric)::integer END
    WHEN 'quick-math' THEN CASE WHEN jsonb_typeof(p->'correct') = 'number' THEN round((p->'correct')::text::numeric)::integer END
  END,
  CASE format
    WHEN 'counting-boxes' THEN CASE WHEN jsonb_typeof(p->'completedLevel') = 'number' THEN round((p->'completedLevel')::text::numeric)::integer END
    WHEN 'number-memory' THEN CASE WHEN jsonb_typeof(p->'completedLevel') = 'number' THEN round((p->'completedLevel')::text::numeric)::integer END
    WHEN 'visual-memory' THEN CASE WHEN jsonb_typeof(p->'level') = 'number' THEN round((p->'level')::text::numeric)::integer END
    WHEN 'odd-one-out' THEN CASE WHEN jsonb_typeof(p->'level') = 'number' THEN round((p->'level')::text::numeric)::integer END
    WHEN 'object-memory' THEN CASE WHEN jsonb_typeof(p->'levelReached') = 'number' THEN round((p->'levelReached')::text::numeric)::integer END
  END,
  CASE WHEN format IN ('odd-one-out', 'quick-math', 'object-memory') THEN CASE WHEN jsonb_typeof(p->'correct') = 'number' THEN round((p->'correct')::text::numeric)::integer END END,
  CASE WHEN format IN ('quick-math', 'object-memory') THEN CASE WHEN jsonb_typeof(p->'incorrect') = 'number' THEN round((p->'incorrect')::text::numeric)::integer END END,
  CASE WHEN format = 'reaction-time' THEN
    (SELECT avg((a->>'milliseconds')::double precision) FROM jsonb_array_elements(attempts) AS a) END,
  CASE WHEN format = 'reaction-time' THEN
    (SELECT round(min((a->>'milliseconds')::double precision))::integer FROM jsonb_array_elements(attempts) AS a) END,
  updated_at
FROM runs
WHERE (format <> 'reaction-time' OR jsonb_array_length(coalesce(attempts, '[]'::jsonb)) > 0)
  AND EXISTS (SELECT 1 FROM profiles WHERE profiles.id = runs.host)
ON CONFLICT (room_id) DO NOTHING;
