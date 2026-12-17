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

-- Validate JSON numbers before narrowing. Use numeric for the reaction time
-- average. This helper lives only in the migration connection's temporary schema.
CREATE OR REPLACE FUNCTION pg_temp.solo_value(v jsonb) RETURNS numeric
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT CASE WHEN jsonb_typeof(v) = 'number'
    AND v BETWEEN '0'::jsonb AND '2147483647'::jsonb THEN v::numeric END
$$;

-- A missing optional metric becomes NULL. Skip rows without a usable primary
-- result, ambiguous games, invalid fixed lengths or incomplete reaction data.
WITH solo AS MATERIALIZED (
  SELECT r.id, r.code, r.updated_at, r.state, (r.state->>'hostId')::uuid AS host,
    f.format, r.state->f.game AS game
  FROM live_rooms AS r
  CROSS JOIN LATERAL (
    SELECT game, format, count(*) OVER () AS matches FROM (VALUES
      ('survival', 'counting-boxes'), ('memory', 'visual-memory'),
      ('numberMemory', 'number-memory'), ('reaction', 'reaction-time'),
      ('odd', 'odd-one-out'), ('quickMath', 'quick-math'), ('objectMemory', 'object-memory')
    ) AS games(game, format) WHERE r.state ? game
  ) AS f
  WHERE r.state->>'mode' = 'solo' AND r.state->>'status' = 'completed'
    AND NOT (r.state ? 'mixed') AND f.matches = 1
    AND r.state->>'hostId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND jsonb_typeof(r.state->f.game->'players') = 'array'
), runs AS MATERIALIZED (
  SELECT solo.*, game->'players'->0 AS p
  FROM solo WHERE jsonb_array_length(game->'players') = 1
    AND EXISTS (SELECT 1 FROM profiles WHERE profiles.id = solo.host)
), results AS (
  SELECT id, host, code, format, updated_at,
    pg_temp.solo_value(state->'experienceVersion')::integer AS experience,
    CASE WHEN format = 'odd-one-out' THEN pg_temp.solo_value(game->'roundCount')::integer END AS rounds,
    CASE WHEN format IN ('odd-one-out','number-memory','visual-memory') THEN pg_temp.solo_value(p->'score')::integer
         WHEN format = 'quick-math' THEN pg_temp.solo_value(p->'correct')::integer END AS score,
    pg_temp.solo_value(CASE
      WHEN format IN ('counting-boxes','number-memory') THEN p->'completedLevel'
      WHEN format IN ('visual-memory','odd-one-out') THEN p->'level'
      WHEN format = 'object-memory' THEN p->'levelReached' END)::integer AS level,
    CASE WHEN format IN ('odd-one-out','quick-math','object-memory') THEN pg_temp.solo_value(p->'correct')::integer END AS correct,
    CASE WHEN format IN ('quick-math','object-memory') THEN pg_temp.solo_value(p->'incorrect')::integer END AS incorrect,
    timing.average_ms, timing.fastest_ms
  FROM runs
  LEFT JOIN LATERAL (
    SELECT avg(ms)::double precision AS average_ms, min(ms)::integer AS fastest_ms
    FROM (SELECT pg_temp.solo_value(a->'milliseconds') AS ms
      FROM jsonb_array_elements(CASE WHEN format = 'reaction-time' AND jsonb_typeof(p->'attempts') = 'array'
        THEN p->'attempts' ELSE '[]'::jsonb END) AS a) times
    HAVING count(*) = 5 AND count(ms) = 5 AND bool_and(ms <= 1000 AND ms = trunc(ms))
  ) timing ON true
  WHERE p->>'playerId' = state->>'hostId'
    AND coalesce(p->'left', 'false'::jsonb) = 'false'::jsonb
    AND coalesce(p->>'finishReason', '') <> 'left'
    AND (NOT (state ? 'players') OR state->'players' @> jsonb_build_array(jsonb_build_object('id', state->>'hostId')))
    AND (format <> 'reaction-time' OR p->>'finishReason' = 'complete')
    AND (format <> 'odd-one-out' OR NOT (game ? 'roundCount')
         OR pg_temp.solo_value(game->'roundCount') IN (5,10,15,20))
)
INSERT INTO solo_runs (room_id, guest_id, code, format, experience_version, round_count,
  score, level, correct, incorrect, average_ms, fastest_ms, completed_at)
SELECT id, host, code, format, experience, rounds, score, level, correct, incorrect,
  average_ms, fastest_ms, updated_at
FROM results WHERE CASE
  WHEN format IN ('odd-one-out','quick-math') THEN score IS NOT NULL
  WHEN format = 'reaction-time' THEN average_ms IS NOT NULL
  ELSE level IS NOT NULL END
ON CONFLICT (room_id) DO NOTHING;

DROP FUNCTION pg_temp.solo_value(jsonb);
