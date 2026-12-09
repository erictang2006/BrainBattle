-- The scheduler searches running rooms frequently and addresses watched rooms by code.
CREATE INDEX IF NOT EXISTS live_rooms_running_code ON live_rooms (code)
WHERE (state->>'status') = 'running';
