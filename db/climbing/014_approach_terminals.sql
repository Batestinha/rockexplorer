BEGIN;
-- Approaches end on their sector's published outline as stored geometry (2026-11-10): the owner keeps each approach's
-- terminal (cut at the first crossing, or a generated extension) in step with outlines and edits. One row per pass
-- scope: the change sequence its last snapshot covered. The first row is written by the release's reviewed pass.
CREATE TABLE climbing.approach_terminal_watermarks (
  scope text PRIMARY KEY,
  sequence bigint NOT NULL,
  reconciled_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='climbing_runtime') THEN
  GRANT SELECT,INSERT,UPDATE ON climbing.approach_terminal_watermarks TO climbing_runtime;
 END IF;
END $$;
INSERT INTO climbing.migrations(version) VALUES(14);
COMMIT;
