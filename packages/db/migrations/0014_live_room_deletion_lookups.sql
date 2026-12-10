-- Additive. Lets account deletion find every live room that names a guest without casting each room's
-- JSON to text under the exclusive guest-data lock. Roster membership already uses
-- live_rooms_safety_members (0010); these cover the two references that can outlive membership.

-- A lobby keeps its hostId after its last player leaves or safety-exits, and older rooms can name a host
-- who is no longer on the roster. Queries must use exactly state->>'hostId' to match this expression.
CREATE INDEX IF NOT EXISTS live_rooms_host ON live_rooms ((state->>'hostId'));

-- Rooms that link to a rematch room must drop the link when deletion removes that room. Only completed
-- rooms and archives carry the key, so the partial index stays small. Queries must repeat the predicate.
CREATE INDEX IF NOT EXISTS live_rooms_rematch_code ON live_rooms ((state->>'rematchCode'))
  WHERE state ? 'rematchCode';
