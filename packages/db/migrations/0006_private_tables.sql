-- The API uses the database connection directly. Its browser roles need no table grants.
DO $$
DECLARE
  client_role text;
BEGIN
  ALTER TABLE brain_migrations ENABLE ROW LEVEL SECURITY;
  REVOKE ALL PRIVILEGES ON profiles, matches, rounds, attempts, live_rooms, brain_migrations FROM PUBLIC;
  FOR client_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated') LOOP
    EXECUTE format(
      'REVOKE ALL PRIVILEGES ON profiles, matches, rounds, attempts, live_rooms, brain_migrations FROM %I',
      client_role
    );
  END LOOP;
END $$;
