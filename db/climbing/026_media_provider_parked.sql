BEGIN;
-- A provider media change whose place cannot be synchronized yet (its snapshot lags the change, or its proof fails)
-- waits here on its own; the provider cursor moves past it, so every other place keeps publishing (2.6.0).
-- Live 2026-11-19: one lagging Rockdev place held every publication at the cursor for over an hour.
-- Rows are the durable parked set: a restart keeps them; a change leaves only once its place applies a snapshot at
-- or after its sequence. Later changes of a parked place park behind it, so a place's changes apply in order.
CREATE TABLE climbing.media_provider_parked (
  provider text NOT NULL REFERENCES climbing.media_provider_cursors(provider),
  place_id text NOT NULL CHECK(length(place_id) BETWEEN 1 AND 200),
  sequence bigint NOT NULL CHECK(sequence>0),
  reason text NOT NULL CHECK(length(reason) BETWEEN 1 AND 500),
  parked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
  next_check_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(provider,place_id,sequence)
);
CREATE INDEX media_provider_parked_due ON climbing.media_provider_parked(provider,next_check_at);
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='climbing_runtime') THEN
  GRANT SELECT,INSERT,UPDATE,DELETE ON climbing.media_provider_parked TO climbing_runtime;
 END IF;
END $$;
INSERT INTO climbing.migrations(version) VALUES(26);
COMMIT;
