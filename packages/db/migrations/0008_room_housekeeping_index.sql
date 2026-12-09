-- Bound the slow housekeeping pass without scanning completed match history.
CREATE INDEX IF NOT EXISTS live_rooms_housekeeping_order ON live_rooms (updated_at, id)
WHERE (state->>'status') IN ('lobby', 'running');
